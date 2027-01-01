import SkillPreviewPanel from '../components/admin/SkillPreviewPanel';
import FacetEditor from '../components/templates/FacetEditor';
import { isFacetTag, parseFacets, templatesToCsv, withFacets } from '../lib/templateFacets';
import { listPreviewMedia, pickPreviewMedia } from '../lib/previewMediaLibrary';
import { checkAnswerAgainstResultSchema } from '../lib/skillResultTypes';
import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  Box, Container, Typography, AppBar, Toolbar, Tabs, Tab, Paper,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TablePagination,
  TableSortLabel,
  Button, IconButton, Chip, Dialog, DialogTitle, DialogContent,
  DialogActions, TextField, Switch, Alert, Snackbar,
  CircularProgress, Tooltip, Stack, Select, MenuItem, FormControl, InputLabel,
  LinearProgress, Accordion, AccordionSummary, AccordionDetails, Link, useMediaQuery,
} from '@mui/material';
import {
  Delete, Edit, ArrowBack, Refresh, Home, Preview,
  EditNote, PhotoLibrary, DeleteForever, ExpandMore, PushPin, AutoFixHigh, Stop,
  CloudDownload, OpenInNew, ContentCopy, Assessment, LibraryAdd,
} from '@mui/icons-material';
import { useNavigate } from 'react-router-dom';
import {
  listAllTemplateSummaries, getAdminTemplates, updateTemplate, deleteTemplate, renameTemplateId,
  normalizeTemplateId, templateImagePrefix,
  listAllProjectSummaries, getAdminProjects,
  updateProjectAdmin, deleteProjectAdmin, copyProjectToAdmin, projectCopyName,
  checkIsAdmin,
} from '../lib/templateManager';
import { findDuplicateQuestionNames, repairDuplicateQuestionNames } from '../lib/questionNames';
import {
  listAllLiveSurveys,
  approveLiveListing,
  revokeLiveListing,
  updateLiveListing,
  deleteLiveListing,
  formatLiveWindow,
  computeLiveStatus,
} from '../lib/liveSurveyManager';
import { supabase } from '../lib/supabase';
import { normalizeMediaEntry, IMAGE_COMPRESS_TARGET_BYTES, inferMediaType } from '../lib/mediaUtils';
import PreviewMediaLibraryManagement from '../components/admin/PreviewMediaLibraryManagement';
import {
  listSubmittedSkills, updateSkill, deleteSkill, getSkillStatus,
} from '../lib/skillManager';
import {
  isR2Configured, uploadImageToR2, listImagesFromR2, deleteImagesFromR2,
} from '../lib/r2';
import { asyncPool } from '../lib/asyncPool';
import SurveyPreview from '../components/admin/SurveyPreview';
import SurveyBuilder from '../components/admin/SurveyBuilder';
import FeatureExtractionJobs from '../components/admin/FeatureExtractionJobs';
import MediaPreannotateDialog from '../components/admin/MediaPreannotateDialog';
import { loadUserSpatialSettings } from '../lib/spatialSettingsStore';
import { runAllFeaturesForPrefix } from '../lib/runFeatureExtraction';
import { useAuth } from '../contexts/AuthContext';
import {
  featureCsvKey,
  FEATURE_MODELS,
  preannotationKey,
  SAM_PREANNOT_MODEL,
  loadFeaturesMapFromR2,
  featureStatusFromMap,
} from '../lib/imageFeaturesR2';
import AdminShell from '../components/layout/AdminShell';
import RegionSwitcher from '../components/admin/RegionSwitcher';
import ConfirmDialog from '../components/layout/ConfirmDialog';
import AdminScopedMediaLibrary from '../components/admin/AdminScopedMediaLibrary';
import ResearchDeepSearch from '../components/admin/ResearchDeepSearch';
import SurveyDesignRequestManagement from '../components/admin/SurveyDesignRequestManagement';
import SpBenchManagement from '../components/admin/SpBenchManagement';
import ContentSubmissionManagement from '../components/admin/ContentSubmissionManagement';
import NewsManagement from '../components/admin/NewsManagement';
import SharedAssistantSubsidy from '../components/admin/SharedAssistantSubsidy';
import { getAssistantSubsidy } from '../lib/adminSubsidyApi';
import { freeModelExpiry } from '../lib/freeModelPrices';
import AdminProjectResultsDialog from '../components/admin/AdminProjectResultsDialog';
import AdminSpSchemeDiagnosisDialog from '../components/admin/AdminSpSchemeDiagnosisDialog';
import { SP_SCHEME_KIND_LABELS, diagnoseSpSchemeProject, spSchemeOverviewSummary } from '../lib/spSchemeDiagnosis';
import { toAdminPreviewProject } from '../lib/adminPreviewProject';
import { setActiveProject } from '../lib/projectManager';
import AdminUsersSection from '../components/AdminUsersSection';
import SiteGrowthSection from '../components/SiteGrowthSection';
import LibraryUsage from '../components/admin/LibraryUsage';
import SiteFeedbackManagement from '../components/admin/SiteFeedbackManagement';
import {
  coverSourceDetail,
  describeTemplateCover,
  resolveCoverStatuses,
  TemplateCoverStatus,
} from '../lib/templateCover';
import { useLanguageRefresh } from '../contexts/RegionContext';
import { tr } from '../lib/adminLang';

const projectImagePrefix = (project) => `${project.user_id}/${project.id}/`;
// Light list rows carry a count; full rows carry the media list.
const projectImageCount = (project) => (
  Array.isArray(project.preloadedImages) ? project.preloadedImages.length : (project.imageCount ?? null)
);
const projectSurveyPath = (projectId) => `/survey?project=${encodeURIComponent(projectId)}`;
const projectSurveyUrl = (projectId) => `${window.location.origin}${projectSurveyPath(projectId)}`;

// ─── Edit Template Dialog ────────────────────────────────────────────────────

function EditTemplateDialog({ template, open, onClose, onSaved }) {
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [migrateProgress, setMigrateProgress] = useState({ label: '', current: 0, total: 0 });

  useEffect(() => {
    if (template) {
      setForm({
        id:                  template.id                || '',
        name:                template.name              || '',
        description:         template.description       || '',
        author:              template.author            || '',
        year:                template.year              || '',
        category:            template.category          || '',
        tags:                (template.tags || []).filter((t) => !isFacetTag(t)).join(', '),
        facets:              parseFacets(template.tags),
        paper_url:           template.website           || '',
        huggingface_dataset: template.huggingfaceDataset || '',
      });
      setMigrateProgress({ label: '', current: 0, total: 0 });
      setError('');
    }
  }, [template]);

  const idChanged = template && normalizeTemplateId(form.id) !== template.id;

  const handleSave = async () => {
    setSaving(true);
    setError('');
    setMigrateProgress({ label: idChanged ? tr('准备迁移…', "Preparing migration…") : tr('正在保存…', "Saving…"), current: 0, total: 0 });
    try {
      const nextId = normalizeTemplateId(form.id);
      const fields = {
        name:                form.name,
        description:         form.description,
        author:              form.author,
        year:                form.year,
        category:            form.category,
        tags:                withFacets(form.tags.split(',').map(t => t.trim()).filter(Boolean), form.facets),
        paper_url:           form.paper_url,
        huggingface_dataset: form.huggingface_dataset.trim() || null,
      };
      if (nextId !== template.id) {
        await renameTemplateId(template.id, nextId, fields, ({ label, current, total }) => {
          setMigrateProgress({ label, current, total });
        });
      } else {
        await updateTemplate(template.id, fields);
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
      setMigrateProgress({ label: '', current: 0, total: 0 });
    }
  };

  if (!template) return null;
  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="sm" fullWidth disableEscapeKeyDown={saving}>
      <DialogTitle>{tr("编辑模板: ", "Edit template: ")}{template.name}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField
            label={tr("模板 ID", "Template ID")}
            value={form.id || ''}
            onChange={(e) => setForm((f) => ({ ...f, id: normalizeTemplateId(e.target.value) }))}
            fullWidth
            size="small"
            helperText={tr(`云端图片路径：${templateImagePrefix(form.id || template.id)}（修改 ID 会同步移动 R2 文件夹）`, `Cloud image path: ${templateImagePrefix(form.id || template.id)} (changing the ID also moves the R2 folder)`)}
          />
          {[
            { label: tr('名称', "Name"), key: 'name' },
            { label: tr('描述', "Description"), key: 'description', multiline: true, rows: 3 },
            { label: tr('作者', "Authors"), key: 'author' },
            { label: tr('年份', "Year"), key: 'year' },
            { label: tr('其他标签 (逗号分隔)', "Other tags (comma-separated)"), key: 'tags' },
            { label: tr('论文链接', "Paper link"), key: 'paper_url' },
            { label: 'HuggingFace Dataset', key: 'huggingface_dataset',
              placeholder: 'username/dataset-name',
              helperText: tr('可选，留空表示不绑定。例如 sijiey/Thermal-Affordance-Dataset', "Optional; leave empty for no link. Example: sijiey/Thermal-Affordance-Dataset"),
            },
          ].map(({ label, key, multiline, rows, placeholder, helperText }) => (
            <TextField
              key={key}
              label={label}
              value={form[key] || ''}
              onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))}
              fullWidth
              size="small"
              multiline={multiline}
              rows={rows}
              placeholder={placeholder}
              helperText={helperText}
            />
          ))}
          <Typography variant="subtitle2" sx={{ pt: 1 }}>{tr("分类标签（模板库页的筛选）", "Category tags (filters on the template library page)")}</Typography>
          <FacetEditor value={form.facets || {}} onChange={(facets) => setForm((f) => ({ ...f, facets }))} />
          <FormControl fullWidth size="small">
            <InputLabel>{tr("旧分类（兼容，可不填）", "Legacy category (compatibility, optional)")}</InputLabel>
            <Select
              value={form.category || ''}
              onChange={e => setForm(f => ({ ...f, category: e.target.value }))}
              label={tr("旧分类（兼容，可不填）", "Legacy category (compatibility, optional)")}
            >
              <MenuItem value="">None</MenuItem>
              <MenuItem value="Academic Research">Academic Research</MenuItem>
              <MenuItem value="Urban Theory">Urban Theory</MenuItem>
              <MenuItem value="AI Template">AI Template</MenuItem>
            </Select>
          </FormControl>

          {saving && (
            <Box sx={{ p: 2, bgcolor: 'action.hover', borderRadius: 1 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
                <Typography variant="body2" sx={{ fontWeight: 500 }}>
                  {migrateProgress.label || (idChanged ? tr('正在迁移模板…', "Migrating template…") : tr('正在保存…', "Saving…"))}
                </Typography>
                {migrateProgress.total > 0 && (
                  <Typography variant="body2" color="text.secondary">
                    {migrateProgress.current} / {migrateProgress.total}
                  </Typography>
                )}
              </Box>
              <LinearProgress
                variant={migrateProgress.total > 0 ? 'determinate' : 'indeterminate'}
                value={migrateProgress.total > 0
                  ? (migrateProgress.current / migrateProgress.total) * 100
                  : undefined}
                sx={{ height: 6, borderRadius: 3 }}
              />
            </Box>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>{tr("取消", "Cancel")}</Button>
        <Button onClick={handleSave} variant="contained" disabled={saving}>
          {saving ? <CircularProgress size={18} /> : tr('保存', "Save")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ─── Survey Builder Editor Dialog ───────────────────────────────────────────

function SurveyBuilderDialog({ template, open, onClose, onSaved }) {
  const [draftConfig, setDraftConfig] = useState(null);
  const [saving, setSaving]           = useState(false);
  const [error, setError]             = useState('');

  useEffect(() => {
    if (template && open) {
      setDraftConfig(JSON.parse(JSON.stringify(template.config || {})));
      setError('');
    }
  }, [template, open]);

  const handleSave = async () => {
    if (!draftConfig) return;
    setSaving(true);
    setError('');
    try {
      await updateTemplate(template.id, { survey_config: draftConfig });
      onSaved();
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  if (!template) return null;

  // Surface the template's image folder to SurveyBuilder/SurveyPreview as if
  // it were a regular project so admins can iterate against real images.
  const fakeProject = {
    id: `tpl-${template.id}`,
    name: template.name,
    preloadedImages: Array.isArray(template.preloadedImages) ? template.preloadedImages : [],
    imageDatasetConfig: template.imageDatasetConfig || template.image_dataset_config || {},
  };

  return (
    <Dialog open={open} onClose={onClose} fullScreen>
      <AppBar position="static" color="default" elevation={1}
        sx={{ flexShrink: 0 }}>
        <Toolbar>
          <IconButton edge="start" onClick={onClose} sx={{ mr: 1 }}>
            <ArrowBack />
          </IconButton>
          <Typography variant="h6" sx={{ flex: 1 }}>
            {tr("编辑调查内容 — ", "Edit survey content — ")}{template.name}
          </Typography>
          {error && (
            <Alert severity="error" sx={{ mr: 2, py: 0 }}>{error}</Alert>
          )}
          <Button onClick={onClose} sx={{ mr: 1 }}>{tr("取消", "Cancel")}</Button>
          <Button variant="contained" onClick={handleSave} disabled={saving}>
            {saving ? <CircularProgress size={18} /> : tr('保存', "Save")}
          </Button>
        </Toolbar>
      </AppBar>
      <Box sx={{ flex: 1, overflow: 'auto' }}>
        {draftConfig && (
          <SurveyBuilder
            key={template.id}
            config={draftConfig}
            onChange={setDraftConfig}
            currentProject={fakeProject}
            onNextStep={null}
            hideAssistant
          />
        )}
      </Box>
    </Dialog>
  );
}

// ─── Survey Preview Dialog ───────────────────────────────────────────────────

function SurveyPreviewDialog({ template, open, onClose }) {
  if (!template) return null;
  // SurveyPreview already knows how to randomly draw from preloadedImages on
  // currentProject. We synthesise a minimal project-shaped object so the
  // template's own image folder is used in preview, just like a real project.
  const previewProject = {
    id: `tpl-${template.id}`,
    name: template.name,
    preloadedImages: Array.isArray(template.preloadedImages) ? template.preloadedImages : [],
    // Required for set/category assignment — tags live here, not on the question alone.
    imageDatasetConfig: template.imageDatasetConfig || template.image_dataset_config || {},
  };
  return (
    <Dialog open={open} onClose={onClose} maxWidth="lg" fullWidth
      PaperProps={{ sx: { height: '90vh' } }}>
      <DialogTitle>
        {tr("预览模板 — ", "Preview template — ")}{template.name}
        <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>
          {tr("(只读 · 使用模板图片 ", "(read-only · template images: ")}{previewProject.preloadedImages.length}{tr(" 张)", " )")}
        </Typography>
      </DialogTitle>
      <DialogContent sx={{ p: 0, overflow: 'auto' }}>
        <SurveyPreview config={template.config} currentProject={previewProject} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{tr("关闭", "Close")}</Button>
      </DialogActions>
    </Dialog>
  );
}

// ─── Template Images Dialog ─────────────────────────────────────────────────

// Mirrors the client-side compressor in ImageDataset.js but kept local so
// AdminDashboard has no implicit cross-component dependency.
function compressImage(file, maxBytes = IMAGE_COMPRESS_TARGET_BYTES, quality = 0.85) {
  return new Promise((resolve) => {
    if (file.size <= maxBytes) { resolve(file); return; }
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const canvas = document.createElement('canvas');
      let { width, height } = img;
      const maxDim = 1920;
      if (width > maxDim || height > maxDim) {
        const scale = Math.min(maxDim / width, maxDim / height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').drawImage(img, 0, 0, width, height);
      const tryQuality = (q) => {
        canvas.toBlob((blob) => {
          if (!blob) { resolve(file); return; }
          if (blob.size <= maxBytes || q <= 0.3) {
            resolve(new File([blob], file.name.replace(/\.[^.]+$/, '.jpg'), { type: 'image/jpeg' }));
          } else {
            tryQuality(Math.max(q - 0.1, 0.3));
          }
        }, 'image/jpeg', q);
      };
      tryQuality(quality);
    };
    img.onerror = () => resolve(file);
    img.src = url;
  });
}

function TemplateImagesDialog({ template, open, onClose, onSaved, coverStatus }) {
  const { user } = useAuth();
  const [hfToken, setHfToken] = useState('');
  const [falKey, setFalKey] = useState('');
  const [r2FeatureMap, setR2FeatureMap] = useState({});
  const [imagesBoundId, setImagesBoundId] = useState(null);
  const [images, setImages] = useState([]);
  const [thumbnailUrl, setThumbnailUrl] = useState(null);
  const [thumbBusy, setThumbBusy] = useState(false);
  const [thumbError, setThumbError] = useState('');
  const [preannotateTarget, setPreannotateTarget] = useState(null);
  const onSavedRef = useRef(onSaved);
  useEffect(() => { onSavedRef.current = onSaved; }, [onSaved]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!open || !user?.id) return;
      const settings = await loadUserSpatialSettings(user.id);
      if (cancelled) return;
      if (settings?.huggingFaceToken) setHfToken(settings.huggingFaceToken);
      if (settings?.falApiKey) setFalKey(settings.falApiKey);
    })();
    return () => { cancelled = true; };
  }, [open, user?.id]);

  const reloadFeatures = useCallback(async () => {
    if (!template?.id || !isR2Configured()) {
      setR2FeatureMap({});
      return;
    }
    try {
      const map = await loadFeaturesMapFromR2(templateImagePrefix(template.id), FEATURE_MODELS);
      setR2FeatureMap(map);
    } catch (err) {
      console.warn(err);
    }
  }, [template?.id]);

  useEffect(() => {
    if (open && template) {
      setImages(template.preloadedImages || []);
      setThumbnailUrl(template.thumbnail_url || null);
      setThumbError('');
      reloadFeatures();
    }
  }, [open, template, reloadFeatures]);

  const handlePersist = useCallback(async (payload) => {
    if (!template) return;
    const next = { ...payload };
    if (Array.isArray(payload.preloaded_images) && thumbnailUrl) {
      const stillThere = payload.preloaded_images.some((img) => img?.url === thumbnailUrl);
      if (!stillThere) {
        next.thumbnail_url = null;
        setThumbnailUrl(null);
      }
    }
    await updateTemplate(template.id, next);
    if (payload.preloaded_images) setImages(payload.preloaded_images);
    if (onSavedRef.current) onSavedRef.current({ silent: true });
  }, [template, thumbnailUrl]);

  const handleSetThumbnail = useCallback(async (url) => {
    if (!template) return;
    setThumbBusy(true);
    setThumbError('');
    try {
      await updateTemplate(template.id, { thumbnail_url: url || null });
      setThumbnailUrl(url || null);
      if (onSavedRef.current) onSavedRef.current({ silent: true });
    } catch (err) {
      setThumbError(err.message || tr('保存封面失败', "Failed to save cover"));
    } finally {
      setThumbBusy(false);
    }
  }, [template]);

  const templateId = template?.id || null;
  if (templateId !== imagesBoundId) {
    setImagesBoundId(templateId);
    setImages(template?.preloadedImages || []);
    setThumbnailUrl(template?.thumbnail_url || null);
    setThumbError('');
  }
  const libraryImages = templateId && templateId === imagesBoundId
    ? images
    : (template?.preloadedImages || []);
  const landingStatus = template && coverStatus
    ? describeTemplateCover(
      {
        id: template.id,
        name: template.name,
        thumbnail_url: thumbnailUrl,
        preloadedImages: libraryImages,
      },
      {
        coverFile: coverStatus.coverFile,
        extraLibraryUrls: coverStatus.bundled,
        presetUrls: coverStatus.presetUrls,
      },
    )
    : null;

  if (!template) return null;

  return (
    <Dialog open={open} onClose={onClose} maxWidth="lg" fullWidth
      PaperProps={{ sx: { minHeight: '80vh' } }}>
      <DialogTitle>
        {tr("模板媒体 — ", "Template media — ")}{template.name}
        <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>
          (R2: {templateImagePrefix(template.id)})
        </Typography>
      </DialogTitle>
      <DialogContent dividers>
        <Paper variant="outlined" sx={{ p: 1.5, mb: 2, display: 'flex', gap: 1.5, alignItems: 'center' }}>
          <TemplateCoverStatus
            status={landingStatus}
            testId={template.id ? `template-cover-dialog-${template.id}` : 'template-cover-dialog'}
          />
          <Box sx={{ minWidth: 0, flex: 1 }}>
            <Typography variant="subtitle2" fontWeight={700}>{tr("首页模板封面", "Homepage template cover")}</Typography>
            <Typography variant="caption" color="text.secondary" display="block">
              {landingStatus
                ? coverSourceDetail(landingStatus)
                : tr('正在读取封面。专用封面在仓库 cover_images；没有时才用这里设置的图片、模板图库或预览媒体库。', "Reading cover. A dedicated cover lives in the repo's cover_images; only without one does it use the image set here, the template library or the preview media library.")}
            </Typography>
            {thumbError && (
              <Alert severity="error" sx={{ mt: 1, py: 0 }}>{thumbError}</Alert>
            )}
          </Box>
          {thumbnailUrl && (
            <Button size="small" disabled={thumbBusy} onClick={() => handleSetThumbnail(null)}>
              {landingStatus?.source === 'coverFile' ? tr('清除已选图片', "Clear selected image") : tr('清除', "Clear")}
            </Button>
          )}
        </Paper>

        <Accordion defaultExpanded={false} sx={{ mb: 2 }}>
          <AccordionSummary expandIcon={<ExpandMore />}>
            <Box>
              <Typography variant="subtitle2" fontWeight={700}>Spatial features (L0 / Seg)</Typography>
              <Typography variant="caption" color="text.secondary">
                {tr("为模板媒体预计算特征；项目导入时会按文件名自动带上", "Precompute features for template media; projects pick them up by file name on import")}
              </Typography>
            </Box>
          </AccordionSummary>
          <AccordionDetails>
            {!hfToken && (
              <Alert severity="info" sx={{ mb: 1.5 }}>
                {tr("SegFormer 需要 HuggingFace token（在 Media Dataset → Spatial Intelligence 保存）。", "SegFormer needs a HuggingFace token (save it under Media Dataset → Spatial Intelligence).")}
              </Alert>
            )}
            {!falKey && (
              <Alert severity="info" sx={{ mb: 1.5 }}>
                {tr("SAM 预标注需要 fal key（同上）。", "SAM pre-annotation needs a fal key (same place).")}
              </Alert>
            )}
            <FeatureExtractionJobs
              r2Prefix={templateImagePrefix(template.id)}
              images={images}
              hfToken={hfToken}
              onFeaturesUpdated={setR2FeatureMap}
            />
            {images.length > 0 && (
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1.5 }}>
                {images.slice(0, 24).map((img) => {
                  const feat = featureStatusFromMap(r2FeatureMap, img, FEATURE_MODELS);
                  const samOk = feat?.status?.[SAM_PREANNOT_MODEL] === 'ready';
                  return (
                    <Chip
                      key={img.key || img.name}
                      size="small"
                      label={`${img.name}${samOk ? ' · SAM' : ''}`}
                      onClick={() => setPreannotateTarget(img)}
                      variant="outlined"
                    />
                  );
                })}
                {images.length > 24 && (
                  <Typography variant="caption" color="text.secondary">+{images.length - 24} more</Typography>
                )}
              </Stack>
            )}
          </AccordionDetails>
        </Accordion>

        <AdminScopedMediaLibrary
          key={template.id}
          r2Prefix={templateImagePrefix(template.id)}
          owner={{ ...template, preloadedImages: libraryImages }}
          allowTemplateKeys
          rootLabel="(template root)"
          userId={user?.id || 'admin'}
          onPersist={handlePersist}
          onImagesChange={setImages}
          thumbnailUrl={thumbnailUrl}
          onSetThumbnail={handleSetThumbnail}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{tr("关闭", "Close")}</Button>
      </DialogActions>

      <MediaPreannotateDialog
        open={!!preannotateTarget}
        onClose={() => setPreannotateTarget(null)}
        mediaEntry={preannotateTarget}
        r2Prefix={template ? templateImagePrefix(template.id) : ''}
        falKey={falKey}
        projectId=""
        onSaved={() => reloadFeatures()}
      />
    </Dialog>
  );
}

// ─── Template Management Tab ─────────────────────────────────────────────────

// List rows carry a count (and only the cover entries); full rows the whole library.
function templateImageCount(template) {
  return template._summary ? (template.imageCount ?? null) : (template.preloadedImages?.length || 0);
}

function compareTemplateSort(a, b, sortBy) {
  switch (sortBy) {
    case 'name':
      return String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' });
    case 'year': {
      const av = parseInt(String(a.year || ''), 10) || 0;
      const bv = parseInt(String(b.year || ''), 10) || 0;
      return av - bv;
    }
    case 'submitter':
      return String(a.submitter_email || '').localeCompare(String(b.submitter_email || ''), undefined, { sensitivity: 'base' });
    case 'category':
      return String(a.category || '').localeCompare(String(b.category || ''), undefined, { sensitivity: 'base' });
    case 'approved':
      return Number(!!a.is_approved) - Number(!!b.is_approved);
    case 'pinned':
      return Number(!!a.is_pinned) - Number(!!b.is_pinned);
    case 'landing':
      return Number(!!a.show_on_landing) - Number(!!b.show_on_landing);
    case 'images':
      return (templateImageCount(a) || 0) - (templateImageCount(b) || 0);
    case 'createdAt': {
      const av = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const bv = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return av - bv;
    }
    default:
      return 0;
  }
}

function TemplateSortLabel({ column, label, align, sortBy, sortOrder, onSort }) {
  return (
    <TableCell align={align} sortDirection={sortBy === column ? sortOrder : false}>
      <TableSortLabel
        active={sortBy === column}
        direction={sortBy === column ? sortOrder : 'asc'}
        onClick={() => onSort(column)}
      >
        {label}
      </TableSortLabel>
    </TableCell>
  );
}

function TemplateManagement() {
  const { user } = useAuth();
  const [templates, setTemplates]         = useState([]);
  const [coverById, setCoverById]         = useState({});
  const [loading, setLoading]             = useState(false);
  const [editTarget, setEditTarget]       = useState(null);
  const [editOpen, setEditOpen]           = useState(false);
  const [configTarget, setConfigTarget]   = useState(null);
  const [configOpen, setConfigOpen]       = useState(false);
  const [previewTarget, setPreviewTarget] = useState(null);
  const [previewOpen, setPreviewOpen]     = useState(false);
  const [imagesTarget, setImagesTarget]   = useState(null);
  const [imagesOpen, setImagesOpen]       = useState(false);
  const [snack, setSnack]                 = useState({ open: false, msg: '', sev: 'success' });
  const [seedLog, setSeedLog]             = useState('');
  const [sortBy, setSortBy]               = useState('year');
  const [sortOrder, setSortOrder]         = useState('desc');
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [bulkFeat, setBulkFeat]           = useState({
    active: false,
    phase: '',
    templateIndex: 0,
    templateTotal: 0,
    templateName: '',
    imageDone: 0,
    imageTotal: 0,
    log: '',
  });
  const bulkAbortRef = useRef(false);
  const [loadError, setLoadError]         = useState('');
  // false until supabase/admin_project_overview.sql (template counts) has been run.
  const [listComplete, setListComplete]   = useState(true);
  const [openingId, setOpeningId]         = useState(null);
  const [page, setPage]                   = useState(0);
  const [rowsPerPage, setRowsPerPage]     = useState(50);
  const loadSeqRef = useRef(0);

  const showSnack = (msg, sev = 'success') => setSnack({ open: true, msg, sev });

  const handleSort = (column) => {
    setPage(0);
    if (sortBy === column) {
      setSortOrder((o) => (o === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(column);
      setSortOrder(['createdAt', 'year', 'images', 'approved', 'landing', 'pinned'].includes(column) ? 'desc' : 'asc');
    }
  };

  const sortedTemplates = useMemo(() => {
    const dir = sortOrder === 'asc' ? 1 : -1;
    return [...templates].sort((a, b) => compareTemplateSort(a, b, sortBy) * dir);
  }, [templates, sortBy, sortOrder]);

  // The table draws one page at a time (sorting still covers every template).
  const pageCount = Math.max(1, Math.ceil(sortedTemplates.length / rowsPerPage));
  const safePage = Math.min(page, pageCount - 1);
  const pageTemplates = useMemo(
    () => sortedTemplates.slice(safePage * rowsPerPage, (safePage + 1) * rowsPerPage),
    [sortedTemplates, safePage, rowsPerPage],
  );

  // Light rows (no survey config, no full media list); a failure shows the error, not "0".
  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setLoadError('');
    try {
      const { templates: rows, complete } = await listAllTemplateSummaries();
      if (seq !== loadSeqRef.current) return;
      setCoverById({});
      setTemplates(rows);
      setListComplete(complete);
    } catch (err) {
      if (seq === loadSeqRef.current) setLoadError(err?.message || String(err));
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => () => { loadSeqRef.current += 1; }, []);

  // Covers for the templates on screen only (one bundled-files lookup each).
  useEffect(() => {
    let cancelled = false;
    const missing = pageTemplates.filter((t) => !coverById[t.id]);
    if (!missing.length) return undefined;
    resolveCoverStatuses(missing)
      .then((next) => { if (!cancelled) setCoverById((prev) => ({ ...prev, ...next })); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [pageTemplates, coverById]);

  // Dialogs that read the survey config or the media list get the full row first.
  const withFullTemplate = async (template, open) => {
    if (!template?._summary) { open(template); return; }
    setOpeningId(template.id);
    try {
      const [full] = await getAdminTemplates([template.id]);
      if (!full) throw new Error(tr('模板不存在或已被删除', "Template does not exist or was deleted"));
      setTemplates((prev) => prev.map((t) => (t.id === full.id ? full : t)));
      open(full);
    } catch (err) {
      showSnack(tr(`读取模板失败：${err?.message || err}`, `Failed to read template: ${err?.message || err}`), 'error');
    } finally {
      setOpeningId(null);
    }
  };

  const handleBulkFeatures = async ({ runL0 = true, runSeg = true } = {}) => {
    if (!isR2Configured()) {
      showSnack(tr('R2 未配置，无法写入 feature CSV', "R2 is not configured, cannot write feature CSV"), 'error');
      return;
    }
    if (runSeg) {
      const settings = user?.id ? await loadUserSpatialSettings(user.id) : null;
      if (!String(settings?.huggingFaceToken || '').trim()) {
        showSnack(tr('请先在任意项目的 Spatial Intelligence 中保存 HuggingFace token', "Save a HuggingFace token in Spatial Intelligence of any project first"), 'error');
        return;
      }
    }

    const candidates = templates;
    if (!candidates.length) {
      showSnack(tr('暂无模板', "No templates"), 'warning');
      return;
    }

    const label = runL0 && runSeg ? 'L0 + Seg' : runL0 ? 'L0' : 'Seg';
    const estimatedWithImages = candidates.filter((t) => (templateImageCount(t) || 0) > 0).length;
    setConfirmDialog({
      title: tr(`一键提取全部模板 ${label}`, `Extract ${label} for all templates`),
      message:
        tr(`将扫描全部 ${candidates.length} 个模板（约 ${estimatedWithImages} 个已登记图片），`, `This scans all ${candidates.length} templates (about ${estimatedWithImages} with registered images), `)
        + tr(`对实际有图的依次提取 ${label}；已完成的图片会跳过，写入方式与单模板图片页相同。可随时停止。`, `and extracts ${label} for those that really have images; finished images are skipped and written the same way as on a single template's image page. You can stop at any time.`),
      confirmLabel: tr('开始', "Start"),
      confirmColor: 'primary',
      onConfirm: async () => {
        setConfirmDialog(null);
        bulkAbortRef.current = false;
        const settings = user?.id ? await loadUserSpatialSettings(user.id) : null;
        const hfToken = settings?.huggingFaceToken || '';

        let templatesDone = 0;
        let templatesWithImages = 0;
        let imagesL0 = 0;
        let imagesSeg = 0;
        let imagesSkippedL0 = 0;
        let imagesSkippedSeg = 0;
        const errors = [];

        setBulkFeat({
          active: true,
          phase: 'scan',
          templateIndex: 0,
          templateTotal: candidates.length,
          templateName: '',
          imageDone: 0,
          imageTotal: 0,
          log: tr(`开始批量 ${label}：扫描 ${candidates.length} 个模板…`, `Starting batch ${label}: scanning ${candidates.length} templates…`),
        });

        for (let i = 0; i < candidates.length; i += 1) {
          if (bulkAbortRef.current) break;
          const t = candidates[i];
          const prefix = templateImagePrefix(t.id);
          setBulkFeat((s) => ({
            ...s,
            phase: 'list',
            templateIndex: i + 1,
            templateName: t.name || t.id,
            imageDone: 0,
            imageTotal: 0,
            log: tr(`[${i + 1}/${candidates.length}] ${t.name || t.id} — 列出图片…`, `[${i + 1}/${candidates.length}] ${t.name || t.id} — listing images…`),
          }));

          let images = [];
          try {
            const listed = await listImagesFromR2(prefix);
            if (listed.success && listed.images?.length) {
              images = listed.images
                .filter((img) => {
                  const key = String(img.key || img.name || '');
                  return !key.includes('/features/') && !key.includes('/preannotations/');
                })
                .map((img) => normalizeMediaEntry({
                  url: img.url,
                  name: img.name,
                  type: img.type || inferMediaType(img.name),
                }))
                .filter((m) => m && m.type === 'image' && m.url);
            }
          } catch (err) {
            console.warn(err);
          }
          let library = t.preloadedImages || [];
          if (!images.length && t._summary && templateImageCount(t) !== 0) {
            try {
              // eslint-disable-next-line no-await-in-loop
              const [full] = await getAdminTemplates([t.id]);
              library = full?.preloadedImages || [];
            } catch (err) {
              console.warn(err);
            }
          }
          if (!images.length && library.length) {
            images = library
              .map((img) => normalizeMediaEntry(img))
              .filter((m) => m && m.type === 'image' && m.url);
          }
          if (!images.length) continue;

          templatesWithImages += 1;
          try {
            // eslint-disable-next-line no-await-in-loop
            const result = await runAllFeaturesForPrefix({
              r2Prefix: prefix,
              images,
              hfToken,
              runL0,
              runSeg,
              shouldAbort: () => bulkAbortRef.current,
              onProgress: ({ phase, done, total }) => {
                setBulkFeat((s) => ({
                  ...s,
                  phase,
                  templateIndex: i + 1,
                  templateName: t.name || t.id,
                  imageDone: done,
                  imageTotal: total,
                  log: `[${i + 1}/${candidates.length}] ${t.name || t.id} — ${phase.toUpperCase()} ${done}/${total}`,
                }));
              },
            });
            imagesL0 += result.l0?.done || 0;
            imagesSeg += result.seg?.done || 0;
            imagesSkippedL0 += result.l0?.skipped || 0;
            imagesSkippedSeg += result.seg?.skipped || 0;
            templatesDone += 1;
            if (result.stopped) break;
          } catch (err) {
            errors.push(`${t.id}: ${err.message || String(err)}`);
            setBulkFeat((s) => ({
              ...s,
              log: tr(`[${i + 1}/${candidates.length}] ${t.name || t.id} — 失败: ${err.message || err}`, `[${i + 1}/${candidates.length}] ${t.name || t.id} — failed: ${err.message || err}`),
            }));
          }
        }

        const stopped = bulkAbortRef.current;
        setBulkFeat((s) => ({
          ...s,
          active: false,
          phase: '',
          log: stopped
            ? tr(`已停止。处理 ${templatesDone}/${templatesWithImages} 个有图模板（共扫描 ${candidates.length}）。L0 新写 ${imagesL0}（跳过 ${imagesSkippedL0}），Seg 新写 ${imagesSeg}（跳过 ${imagesSkippedSeg}）。`, `Stopped. Processed ${templatesDone}/${templatesWithImages} templates with images (${candidates.length} scanned). L0 new ${imagesL0} (skipped ${imagesSkippedL0}), Seg new ${imagesSeg} (skipped ${imagesSkippedSeg}).`)
            : tr(`完成。处理 ${templatesDone}/${templatesWithImages} 个有图模板（共扫描 ${candidates.length}）。L0 新写 ${imagesL0}（跳过 ${imagesSkippedL0}），Seg 新写 ${imagesSeg}（跳过 ${imagesSkippedSeg}）。`, `Done. Processed ${templatesDone}/${templatesWithImages} templates with images (${candidates.length} scanned). L0 new ${imagesL0} (skipped ${imagesSkippedL0}), Seg new ${imagesSeg} (skipped ${imagesSkippedSeg}).`)
              + (errors.length ? tr(` 错误 ${errors.length} 条。`, ` ${errors.length} errors.`) : ''),
        }));
        showSnack(
          stopped ? tr('批量特征提取已停止', "Batch feature extraction stopped") : (errors.length ? tr(`批量完成，有 ${errors.length} 个错误`, `Batch finished with ${errors.length} errors`) : tr('批量特征提取完成', "Batch feature extraction finished")),
          errors.length ? 'warning' : 'success',
        );
        if (errors.length) {
          console.warn('Bulk feature errors:', errors);
        }
      },
    });
  };

  const handleApprove = async (id, value) => {
    try {
      await updateTemplate(id, { is_approved: value });
      showSnack(value ? tr('已批准', "Approved") : tr('已撤销批准', "Approval withdrawn"));
      load();
    } catch (err) {
      showSnack(err.message, 'error');
    }
  };

  const handleLanding = async (id, value) => {
    try {
      await updateTemplate(id, { show_on_landing: value });
      showSnack(value ? tr('已设为首页展示', "Now shown on the homepage") : tr('已取消首页展示', "Removed from the homepage"));
      load();
    } catch (err) {
      showSnack(err.message, 'error');
    }
  };

  const handlePin = async (id, value) => {
    try {
      await updateTemplate(id, { is_pinned: value });
      showSnack(value ? tr('已置顶（所有用户模板库优先显示）', "Pinned (shown first in every user's template library)") : tr('已取消置顶', "Unpinned"));
      load();
    } catch (err) {
      showSnack(err.message, 'error');
    }
  };

  const handleDelete = (id, name) => {
    setConfirmDialog({
      title: tr('删除模板', "Delete template"),
      message: tr(`确认删除模板 "${name}" 吗？此操作不可恢复。`, `Delete template "${name}"? This cannot be undone.`),
      confirmLabel: tr('删除', "Delete"),
      confirmColor: 'error',
      onConfirm: async () => {
        setConfirmDialog(null);
        try {
          // Best-effort cleanup of R2 image folder before removing the row.
          // We don't block deletion on this failing — orphans are easy to spot
          // and the user explicitly opted into a destructive action.
          if (isR2Configured()) {
            try {
              const listed = await listImagesFromR2(templateImagePrefix(id));
              if (listed.success && listed.images.length > 0) {
                await deleteImagesFromR2(listed.images.map((img) => img.key), { allowTemplateKeys: true });
              }
            } catch (cleanupErr) {
              console.warn('Template image cleanup failed:', cleanupErr);
            }
          }
          await deleteTemplate(id);
          showSnack(tr('已删除', "Deleted"));
          load();
        } catch (err) {
          showSnack(err.message, 'error');
        }
      },
    });
  };

  return (
    <Box>
      <Stack direction="row" spacing={2} sx={{ mb: 2 }} alignItems="center" flexWrap="wrap">
        <Typography variant="h6">{tr("模板管理", "Templates")}</Typography>
        <Box flex={1} />
        <Tooltip title={tr("每个模板一行，来源、模态、提问方式、感知概念等各一列（Excel 可直接打开）", "One row per template, with source, modality, question format, perception concept etc. as columns (opens in Excel)")}>
          <span>
            <Button
              variant="outlined"
              startIcon={<CloudDownload />}
              disabled={loading || !templates.length}
              onClick={() => {
                const blob = new Blob([templatesToCsv(templates)], { type: 'text/csv;charset=utf-8' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `sp-survey-templates-${new Date().toISOString().slice(0, 10)}.csv`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              }}
            >
              {tr("导出模板库 CSV", "Export template library CSV")}
            </Button>
          </span>
        </Tooltip>
        <Tooltip title={tr("对所有有图片的模板依次跑 L0 + Seg（跳过已完成，写入 R2 CSV）", "Run L0 + Seg on every template with images (skips finished ones, writes R2 CSV)")}>
          <span>
            <Button
              variant="contained"
              color="secondary"
              startIcon={bulkFeat.active ? <CircularProgress size={16} color="inherit" /> : <AutoFixHigh />}
              onClick={() => handleBulkFeatures({ runL0: true, runSeg: true })}
              disabled={bulkFeat.active || loading}
            >
              {tr("一键提取全部 Features", "Extract all features")}
            </Button>
          </span>
        </Tooltip>
        {bulkFeat.active && (
          <Button
            variant="outlined"
            color="warning"
            startIcon={<Stop />}
            onClick={() => { bulkAbortRef.current = true; }}
          >
            {tr("停止", "Stop")}
          </Button>
        )}
        <Button startIcon={<Refresh />} onClick={load} disabled={loading || bulkFeat.active}>
          {tr("刷新", "Refresh")}
        </Button>
      </Stack>

      {(seedLog || bulkFeat.log) && (
        <Alert
          severity="info"
          sx={{ mb: 2 }}
          onClose={bulkFeat.active ? undefined : () => {
            setSeedLog('');
            setBulkFeat((s) => ({ ...s, log: '' }));
          }}
        >
          {bulkFeat.log || seedLog}
          {bulkFeat.active && bulkFeat.imageTotal > 0 && (
            <Box sx={{ mt: 1 }}>
              <Typography variant="caption" display="block" sx={{ mb: 0.5 }}>
                {tr("模板 ", "templates ")}{bulkFeat.templateIndex}/{bulkFeat.templateTotal}
                {bulkFeat.templateName ? ` · ${bulkFeat.templateName}` : ''}
                {' · '}
                {(bulkFeat.phase || '').toUpperCase()} {bulkFeat.imageDone}/{bulkFeat.imageTotal}
              </Typography>
              <LinearProgress
                variant="determinate"
                value={(100 * bulkFeat.imageDone) / bulkFeat.imageTotal}
              />
            </Box>
          )}
        </Alert>
      )}

      {!listComplete && !loading && !loadError && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {tr("图片数需要先在 Supabase 重新运行 supabase/admin_project_overview.sql。模板列表本身可以正常用。", "Image counts need supabase/admin_project_overview.sql re-run in Supabase first. The template list itself works.")}
        </Alert>
      )}
      {openingId && (
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
          {tr("正在读取模板 ", "Reading templates ")}{openingId}…
        </Typography>
      )}

      {loading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
          <CircularProgress />
        </Box>
      ) : loadError ? (
        <Alert severity="error" action={<Button color="inherit" size="small" onClick={load}>{tr("重试", "Retry")}</Button>}>
          {tr("模板列表没加载出来：", "The template list did not load: ")}{loadError}
        </Alert>
      ) : (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'grey.50' } }}>
                <TemplateSortLabel column="name" label={tr("名称", "Name")} sortBy={sortBy} sortOrder={sortOrder} onSort={handleSort} />
                <TableCell>{tr("封面", "Cover")}</TableCell>
                <TemplateSortLabel column="year" label={tr("年份", "Year")} align="center" sortBy={sortBy} sortOrder={sortOrder} onSort={handleSort} />
                <TemplateSortLabel column="submitter" label={tr("提交者", "Submitter")} sortBy={sortBy} sortOrder={sortOrder} onSort={handleSort} />
                <TemplateSortLabel column="category" label={tr("分类", "Category")} sortBy={sortBy} sortOrder={sortOrder} onSort={handleSort} />
                <TemplateSortLabel column="approved" label={tr("已批准", "Approved")} align="center" sortBy={sortBy} sortOrder={sortOrder} onSort={handleSort} />
                <TemplateSortLabel column="pinned" label={tr("置顶", "Pinned")} align="center" sortBy={sortBy} sortOrder={sortOrder} onSort={handleSort} />
                <TemplateSortLabel column="landing" label={tr("首页展示", "On homepage")} align="center" sortBy={sortBy} sortOrder={sortOrder} onSort={handleSort} />
                <TemplateSortLabel column="images" label={tr("图片", "Images")} align="center" sortBy={sortBy} sortOrder={sortOrder} onSort={handleSort} />
                <TemplateSortLabel column="createdAt" label={tr("提交时间", "Submitted")} sortBy={sortBy} sortOrder={sortOrder} onSort={handleSort} />
                <TableCell align="center">{tr("操作", "Actions")}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {sortedTemplates.length === 0 && (
                <TableRow>
                  <TableCell colSpan={11} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                    {tr("暂无模板数据", "No template data")}
                  </TableCell>
                </TableRow>
              )}
              {pageTemplates.map(t => (
                <TableRow key={t.id} hover sx={t.is_pinned ? { bgcolor: 'warning.50' } : undefined}>
                  <TableCell>
                    <Stack direction="row" spacing={0.75} alignItems="center">
                      {t.is_pinned && (
                        <PushPin fontSize="small" color="warning" sx={{ transform: 'rotate(45deg)' }} />
                      )}
                      <Box>
                        <Typography variant="body2" fontWeight={600}>{t.name}</Typography>
                        <Typography variant="caption" color="text.secondary">{t.id}</Typography>
                      </Box>
                    </Stack>
                  </TableCell>
                  <TableCell>
                    <TemplateCoverStatus
                      status={coverById[t.id]}
                      testId={`template-cover-${t.id}`}
                      compact
                    />
                  </TableCell>
                  <TableCell align="center">
                    <Typography variant="body2">{t.year || '—'}</Typography>
                  </TableCell>
                  <TableCell>
                    <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
                      <Typography variant="body2">{t.submitter_email || '—'}</Typography>
                      {Array.isArray(t.tags) && t.tags.includes('paper-request') && (
                        <Chip size="small" color="info" variant="outlined" label="Paper request" />
                      )}
                    </Stack>
                  </TableCell>
                  <TableCell>
                    <Chip label={t.category} size="small" variant="outlined" />
                  </TableCell>
                  <TableCell align="center">
                    <Switch
                      size="small"
                      checked={!!t.is_approved}
                      onChange={e => handleApprove(t.id, e.target.checked)}
                      color="success"
                    />
                  </TableCell>
                  <TableCell align="center">
                    <Tooltip title={tr("置顶后，所有用户在编辑页模板库中优先看到此模板", "When pinned, every user sees this template first in the editor's template library")}>
                      <Switch
                        size="small"
                        checked={!!t.is_pinned}
                        onChange={e => handlePin(t.id, e.target.checked)}
                        color="warning"
                        disabled={!t.is_approved}
                      />
                    </Tooltip>
                  </TableCell>
                  <TableCell align="center">
                    <Switch
                      size="small"
                      checked={!!t.show_on_landing}
                      onChange={e => handleLanding(t.id, e.target.checked)}
                      color="primary"
                      disabled={!t.is_approved}
                    />
                  </TableCell>
                  <TableCell align="center">
                    <Chip
                      size="small"
                      variant="outlined"
                      color={(templateImageCount(t) || 0) > 0 ? 'success' : 'default'}
                      label={templateImageCount(t) == null ? '…' : tr(`${templateImageCount(t)} 张`, `${templateImageCount(t)}`)}
                    />
                  </TableCell>
                  <TableCell>
                    <Typography variant="caption">
                      {t.createdAt ? new Date(t.createdAt).toLocaleDateString(tr('zh-CN', 'en-US')) : '—'}
                    </Typography>
                  </TableCell>
                  <TableCell align="center">
                    <Stack direction="row" spacing={0.5} justifyContent="center">
                      <Tooltip title={tr("预览调查", "Preview survey")}>
                        <IconButton size="small" color="primary"
                          onClick={() => withFullTemplate(t, (full) => { setPreviewTarget(full); setPreviewOpen(true); })}>
                          <Preview fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title={tr("管理图片", "Manage images")}>
                        <IconButton size="small" color="info"
                          onClick={() => withFullTemplate(t, (full) => { setImagesTarget(full); setImagesOpen(true); })}>
                          <PhotoLibrary fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title={tr("编辑调查内容", "Edit survey content")}>
                        <IconButton size="small" color="secondary"
                          onClick={() => withFullTemplate(t, (full) => { setConfigTarget(full); setConfigOpen(true); })}>
                          <EditNote fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title={tr("编辑元数据", "Edit metadata")}>
                        <IconButton size="small" onClick={() => withFullTemplate(t, (full) => { setEditTarget(full); setEditOpen(true); })}>
                          <Edit fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title={tr("删除", "Delete")}>
                        <IconButton size="small" color="error" onClick={() => handleDelete(t.id, t.name)}>
                          <Delete fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    </Stack>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {sortedTemplates.length > 0 && (
            <TablePagination
              component="div"
              count={sortedTemplates.length}
              page={safePage}
              onPageChange={(_, next) => setPage(next)}
              rowsPerPage={rowsPerPage}
              rowsPerPageOptions={[50, 100, 200]}
              onRowsPerPageChange={(e) => { setRowsPerPage(Number(e.target.value)); setPage(0); }}
              labelRowsPerPage={tr("每页", "Per page")}
              labelDisplayedRows={({ from, to, count }) => tr(`${from}–${to}，共 ${count} 个模板`, `${from}–${to} of ${count} templates`)}
            />
          )}
        </TableContainer>
      )}

      <EditTemplateDialog
        template={editTarget}
        open={editOpen}
        onClose={() => setEditOpen(false)}
        onSaved={() => { load(); showSnack(tr('保存成功', "Saved")); }}
      />

      <SurveyBuilderDialog
        template={configTarget}
        open={configOpen}
        onClose={() => setConfigOpen(false)}
        onSaved={() => { load(); showSnack(tr('调查内容已保存', "Survey content saved")); }}
      />

      <SurveyPreviewDialog
        template={previewTarget}
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
      />

      <TemplateImagesDialog
        template={imagesTarget}
        open={imagesOpen}
        coverStatus={imagesTarget ? coverById[imagesTarget.id] : null}
        onClose={() => { setImagesOpen(false); setImagesTarget(null); }}
        onSaved={(opts) => { load(); if (!opts?.silent) showSnack(tr('模板图片已更新', "Template images updated")); }}
      />

      <Snackbar
        open={snack.open}
        autoHideDuration={3000}
        onClose={() => setSnack(s => ({ ...s, open: false }))}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert severity={snack.sev} onClose={() => setSnack(s => ({ ...s, open: false }))}>
          {snack.msg}
        </Alert>
      </Snackbar>

      <ConfirmDialog
        open={Boolean(confirmDialog)}
        title={confirmDialog?.title}
        message={confirmDialog?.message}
        confirmLabel={confirmDialog?.confirmLabel}
        confirmColor={confirmDialog?.confirmColor || 'error'}
        onConfirm={() => confirmDialog?.onConfirm?.()}
        onCancel={() => setConfirmDialog(null)}
      />
    </Box>
  );
}

// ─── Edit Project Dialog ─────────────────────────────────────────────────────

function EditProjectDialog({ project, open, onClose, onSaved }) {
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (project) {
      setForm({
        name:        project.name        || '',
        description: project.description || '',
      });
    }
  }, [project]);

  const handleSave = async () => {
    setSaving(true);
    setError('');
    try {
      await updateProjectAdmin(project.id, {
        name:        form.name,
        description: form.description,
      });
      onSaved();
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  if (!project) return null;
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{tr("编辑项目: ", "Edit project: ")}{project.name}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField
            label={tr("项目名称", "Project name")}
            value={form.name || ''}
            onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
            fullWidth
            size="small"
          />
          <TextField
            label={tr("描述", "Description")}
            value={form.description || ''}
            onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
            fullWidth
            size="small"
            multiline
            rows={3}
          />
          <TextField
            label={tr("来源模板", "Source template")}
            value={project.template_id || '—'}
            fullWidth
            size="small"
            disabled
            helperText={tr("模板来源为只读信息", "The source template is read-only")}
          />
          <TextField
            label={tr("用户 ID", "User ID")}
            value={project.user_id || '—'}
            fullWidth
            size="small"
            disabled
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>{tr("取消", "Cancel")}</Button>
        <Button onClick={handleSave} variant="contained" disabled={saving}>
          {saving ? <CircularProgress size={18} /> : tr('保存', "Save")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ─── Project Survey Builder Dialog ───────────────────────────────────────────

function ProjectSurveyBuilderDialog({ project, open, onClose, onSaved }) {
  const [draftConfig, setDraftConfig] = useState(null);
  const [saving, setSaving]           = useState(false);
  const [error, setError]             = useState('');

  useEffect(() => {
    if (project && open) {
      setDraftConfig(JSON.parse(JSON.stringify(project.config || {})));
      setError('');
    }
  }, [project, open]);

  const handleSave = async () => {
    if (!draftConfig) return;
    setSaving(true);
    setError('');
    try {
      await updateProjectAdmin(project.id, { survey_config: draftConfig }, {
        expectedDraftUpdatedAt: project.draftUpdatedAt,
      });
      onSaved();
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  if (!project) return null;

  const previewProject = toAdminPreviewProject(project, { config: draftConfig });

  return (
    <Dialog open={open} onClose={onClose} fullScreen>
      <AppBar position="static" color="default" elevation={1} sx={{ flexShrink: 0 }}>
        <Toolbar>
          <IconButton edge="start" onClick={onClose} sx={{ mr: 1 }}>
            <ArrowBack />
          </IconButton>
          <Typography variant="h6" sx={{ flex: 1 }}>
            {tr("编辑调查内容 — ", "Edit survey content — ")}{project.name}
          </Typography>
          {error && (
            <Alert severity="error" sx={{ mr: 2, py: 0 }}>{error}</Alert>
          )}
          <Button onClick={onClose} sx={{ mr: 1 }}>{tr("取消", "Cancel")}</Button>
          <Button variant="contained" onClick={handleSave} disabled={saving}>
            {saving ? <CircularProgress size={18} /> : tr('保存', "Save")}
          </Button>
        </Toolbar>
      </AppBar>
      <Box sx={{ flex: 1, overflow: 'auto' }}>
        {draftConfig && (
          <SurveyBuilder
            key={project.id}
            config={draftConfig}
            onChange={setDraftConfig}
            currentProject={previewProject}
            onNextStep={null}
            hideAssistant
            onRepairComplete={async (fixed) => {
              setDraftConfig(fixed);
              await updateProjectAdmin(project.id, { survey_config: fixed });
              onSaved?.();
            }}
          />
        )}
      </Box>
    </Dialog>
  );
}

// ─── Project Survey Preview Dialog ─────────────────────────────────────────────

function ProjectPreviewDialog({ project, open, onClose }) {
  if (!project) return null;
  const previewProject = toAdminPreviewProject(project);
  return (
    <Dialog open={open} onClose={onClose} maxWidth="lg" fullWidth
      PaperProps={{ sx: { height: '90vh' } }}>
      <DialogTitle>
        {tr("预览项目 — ", "Preview project — ")}{project.name}
        <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>
          {tr("(只读 · 使用项目图片 ", "(read-only · project images: ")}{previewProject.preloadedImages.length}{tr(" 张)", " )")}
        </Typography>
      </DialogTitle>
      <DialogContent sx={{ p: 0, overflow: 'auto' }}>
        <SurveyPreview config={project.config} currentProject={previewProject} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{tr("关闭", "Close")}</Button>
      </DialogActions>
    </Dialog>
  );
}

// ─── Project Images Dialog ───────────────────────────────────────────────────

function ProjectImagesDialog({ project, open, onClose, onSaved }) {
  const onSavedRef = useRef(onSaved);
  useEffect(() => { onSavedRef.current = onSaved; }, [onSaved]);

  const handlePersist = useCallback(async (payload) => {
    if (!project) return;
    await updateProjectAdmin(project.id, payload);
    if (onSavedRef.current) onSavedRef.current({ silent: true });
  }, [project]);

  if (!project) return null;

  return (
    <Dialog open={open} onClose={onClose} maxWidth="lg" fullWidth
      PaperProps={{ sx: { minHeight: '80vh' } }}>
      <DialogTitle>
        {tr("项目媒体 — ", "Project media — ")}{project.name}
        <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>
          (R2: {project.user_id ? projectImagePrefix(project) : 'n/a'})
        </Typography>
      </DialogTitle>
      <DialogContent dividers>
        {!project.user_id && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            {tr("该项目没有 user_id，无法管理 R2 媒体。", "This project has no user_id, so its R2 media cannot be managed.")}
          </Alert>
        )}
        {project.user_id && (
          <AdminScopedMediaLibrary
            r2Prefix={projectImagePrefix(project)}
            owner={project}
            rootLabel="(project root)"
            userId={project.user_id}
            onPersist={handlePersist}
          />
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{tr("关闭", "Close")}</Button>
      </DialogActions>
    </Dialog>
  );
}

// ─── Project Overview Tab ────────────────────────────────────────────────────

function ProjectCopyDialog({ state, onCancel, onConfirm, onOpen }) {
  if (!state) return null;
  const { project, status, progress, result, error } = state;
  const copyName = projectCopyName(project.name);
  const busy = status === 'copying';
  const draftDiffers = project.releaseManaged && project.publishedConfig
    && JSON.stringify(project.publishedConfig) !== JSON.stringify(project.config);
  return (
    <Dialog open onClose={busy ? undefined : onCancel} maxWidth="sm" fullWidth>
      <DialogTitle>{tr("复制项目到我名下", "Copy project to my account")}</DialogTitle>
      <DialogContent dividers>
        {status === 'confirm' && (
          <Stack spacing={1.5}>
            <Typography variant="body2">
              {tr("会新建一个项目「", "This creates a new project “")}<b>{copyName}</b>{tr("」，归你（当前管理员）所有，出现在你自己的 Builder 项目列表里。 你可以在副本上随便改、随便试，", "”, owned by you (the current admin), in your own Builder project list. You can change and test anything on the copy;")}<b>{tr("原项目不会有任何改动", "the original project is not changed at all")}</b>{tr("。", ".")}
            </Typography>
            <Box>
              <Typography variant="subtitle2">{tr("会复制", "Copied")}</Typography>
              <Typography variant="body2" color="text.secondary">
                {tr("调查内容（题目、设置、上传的 SP-Scheme 页面）、项目图片库（图片会复制到你的文件夹）、媒体文件夹设置、已保存的 AI 分析。", "survey content (questions, settings, uploaded SP-Scheme page), project image library (images are copied into your folder), media folder settings, saved AI analyses.")}
              </Typography>
            </Box>
            <Box>
              <Typography variant="subtitle2">{tr("不会复制", "Not copied")}</Typography>
              <Typography variant="body2" color="text.secondary">
                {tr("参与者的回答、协作者、自定义短链接、已发布的历史版本。副本是未发布的新项目，原项目的问卷链接照常收集数据。", "participants' responses, collaborators, custom short links, published history versions. The copy is a new unpublished project; the original's survey link keeps collecting data.")}
              </Typography>
            </Box>
            {draftDiffers && (
              <Alert severity="info">
                {tr("这个项目的草稿和参与者看到的发布版不同。副本复制的是草稿（Builder 里看到的版本）。", "This project's draft differs from the version participants see. The copy takes the draft (the version shown in Builder).")}
              </Alert>
            )}
          </Stack>
        )}
        {busy && (
          <Stack spacing={1.5} alignItems="center" sx={{ py: 2 }}>
            <CircularProgress size={28} />
            <Typography variant="body2">
              {progress?.message || tr('正在复制…', "Copying…")}
              {progress?.total ? ` ${progress.done || 0}/${progress.total}` : ''}
            </Typography>
          </Stack>
        )}
        {status === 'done' && (
          <Stack spacing={1.5}>
            <Alert severity="success">
              {tr("已创建「", "Created “")}{result.project.name}{tr("」，原项目没有改动。", "”; the original project is unchanged.")}
              {result.copiedMedia > 0 ? tr(` 复制了 ${result.copiedMedia} 个图片文件。`, ` Copied ${result.copiedMedia} image files.`) : ''}
            </Alert>
            {result.failedMedia?.length > 0 && (
              <Alert severity="warning">
                {tr("有 ", " ")}{result.failedMedia.length}{tr(" 个文件没复制成功（可能原文件已不存在），副本里这些图片仍然指向原文件，只能看不能改，不影响原项目。", " files could not be copied (the originals may no longer exist). In the copy these images still point to the original files: view-only, and the original project is not affected.")}
              </Alert>
            )}
            <Typography variant="body2" color="text.secondary">
              {tr("副本在你自己的 Builder 项目列表里，在这张表里也会带「副本」标记。", "The copy is in your own Builder project list and is marked “Copy” in this table.")}
            </Typography>
          </Stack>
        )}
        {status === 'error' && (
          <Alert severity="error">{tr("复制失败：", "Copy failed: ")}{error}{tr("。原项目没有改动。", ". The original project is unchanged.")}</Alert>
        )}
      </DialogContent>
      <DialogActions>
        {status === 'confirm' && (
          <>
            <Button onClick={onCancel}>{tr("取消", "Cancel")}</Button>
            <Button variant="contained" startIcon={<LibraryAdd />} onClick={onConfirm}>{tr("复制", "Copy")}</Button>
          </>
        )}
        {status === 'done' && (
          <>
            <Button onClick={onCancel}>{tr("留在这里", "Stay here")}</Button>
            <Button variant="contained" startIcon={<OpenInNew />} onClick={() => onOpen(result.project.id)}>
              {tr("在 Builder 打开副本", "Open the copy in Builder")}
            </Button>
          </>
        )}
        {status === 'error' && <Button onClick={onCancel}>{tr("关闭", "Close")}</Button>}
      </DialogActions>
    </Dialog>
  );
}

function ProjectOverview() {
  const [resultsTarget, setResultsTarget] = useState(null);
  // { project, autoDownload } for the SP-Scheme diagnosis dialog.
  const [diagnosisTarget, setDiagnosisTarget] = useState(null);
  const [schemeOnly, setSchemeOnly] = useState(false);
  const [projects, setProjects]           = useState([]);
  const [loading, setLoading]             = useState(false);
  const [editTarget, setEditTarget]       = useState(null);
  const [editOpen, setEditOpen]           = useState(false);
  const [configTarget, setConfigTarget]   = useState(null);
  const [configOpen, setConfigOpen]       = useState(false);
  const [previewTarget, setPreviewTarget] = useState(null);
  const [previewOpen, setPreviewOpen]     = useState(false);
  const [imagesTarget, setImagesTarget]   = useState(null);
  const [imagesOpen, setImagesOpen]       = useState(false);
  const [snack, setSnack]                 = useState({ open: false, msg: '', sev: 'success' });
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [repairingId, setRepairingId]     = useState(null);
  // { project, status: 'confirm' | 'copying' | 'done' | 'error', progress, result, error }
  const [copyState, setCopyState]         = useState(null);
  const [loadError, setLoadError]         = useState('');
  // false until supabase/admin_project_overview.sql has been run.
  const [listComplete, setListComplete]   = useState(true);
  const [page, setPage]                   = useState(0);
  const [rowsPerPage, setRowsPerPage]     = useState(50);
  const [openingId, setOpeningId]         = useState(null);
  const loadSeqRef = useRef(0);
  const navigate = useNavigate();

  const showSnack = (msg, sev = 'success') => setSnack({ open: true, msg, sev });

  const handleCopySurveyLink = async (projectId) => {
    try {
      await navigator.clipboard.writeText(projectSurveyUrl(projectId));
      showSnack(tr('已复制问卷链接', "Survey link copied"));
    } catch {
      showSnack(tr('复制失败，请手动复制', "Copy failed, please copy it by hand"), 'error');
    }
  };

  // Full rows replace list rows once a project has been opened.
  const mergeFull = useCallback((fullRows) => {
    const byId = new Map(fullRows.map((r) => [r.id, r]));
    setProjects((prev) => prev.map((p) => (byId.has(p.id) ? byId.get(p.id) : p)));
  }, []);

  // One small row per project; a failure shows the error, never "0 projects".
  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setLoadError('');
    try {
      const { projects: rows, complete } = await listAllProjectSummaries();
      if (seq !== loadSeqRef.current) return;
      setProjects(rows);
      setListComplete(complete);
    } catch (err) {
      if (seq === loadSeqRef.current) setLoadError(err?.message || String(err));
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => () => { loadSeqRef.current += 1; }, []);

  // Dialogs that read configs or media get the full row first.
  const withFullProject = async (project, open) => {
    if (!project?._summary) { open(project); return; }
    setOpeningId(project.id);
    try {
      const [full] = await getAdminProjects([project.id]);
      if (!full) throw new Error(tr('项目不存在或已被删除', "Project does not exist or was deleted"));
      mergeFull([full]);
      open(full);
    } catch (err) {
      showSnack(tr(`读取项目失败：${err?.message || err}`, `Failed to read project: ${err?.message || err}`), 'error');
    } finally {
      setOpeningId(null);
    }
  };

  // Uploaded-page (SP-Scheme) projects: kind + whether anything looks wrong.
  const schemeInfo = useMemo(() => {
    const out = {};
    projects.forEach((p) => {
      if (p._summary) {
        const summary = spSchemeOverviewSummary(p.overview);
        if (summary) out[p.id] = summary;
        return;
      }
      try {
        const d = diagnoseSpSchemeProject(p);
        if (d.kind || d.checks.some((c) => c.level === 'error')) {
          out[p.id] = { kind: d.kind, draftDiffers: d.draftDiffers, problems: d.checks.filter((c) => c.level !== 'ok').length };
        }
      } catch (err) {
        console.warn('SP-Scheme diagnosis failed:', p.id, err);
      }
    });
    return out;
  }, [projects]);
  const schemeCount = Object.values(schemeInfo).filter((i) => i.kind).length;
  const visibleProjects = schemeOnly ? projects.filter((p) => schemeInfo[p.id]) : projects;
  // The table draws one page at a time; filters and alerts still see every project.
  const pageCount = Math.max(1, Math.ceil(visibleProjects.length / rowsPerPage));
  const safePage = Math.min(page, pageCount - 1);
  const pageProjects = visibleProjects.slice(safePage * rowsPerPage, (safePage + 1) * rowsPerPage);

  const projectsWithDupIds = useMemo(
    () => projects
      .map((p) => ({
        project: p,
        dups: findDuplicateQuestionNames(p.config),
      }))
      .filter((row) => row.dups.length > 0),
    [projects],
  );

  const handleRepairDuplicates = (project) => {
    const dups = findDuplicateQuestionNames(project.config);
    if (!dups.length) return;
    const names = dups.map((d) => `"${d.name}"×${d.count}`).join(', ');
    setConfirmDialog({
      title: tr('修复重复题目 ID', "Fix duplicate question IDs"),
      message: (
        <Box>
          <Typography variant="body2" sx={{ mb: 1 }}>
            {tr("项目「", "Project “")}{project.name}{tr("」存在重复 question id：", "” has duplicate question ids: ")}{names}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {tr("将保留第一次出现的 id，给后续副本自动改名并写入数据库。已收集答卷里写在旧共享 id 下的答案无法自动拆分。", "The first occurrence keeps its id; later copies are renamed automatically and saved to the database. Answers already collected under the old shared id cannot be split automatically.")}
          </Typography>
        </Box>
      ),
      confirmLabel: tr('修复并保存', "Fix and save"),
      confirmColor: 'warning',
      onConfirm: async () => {
        setConfirmDialog(null);
        setRepairingId(project.id);
        try {
          const { config: fixed, renames, remainingDuplicates } = repairDuplicateQuestionNames(project.config);
          if (!renames.length) {
            throw new Error(tr('未能生成任何改名（配置可能异常）。请打开「编辑调查内容」手动改 name。', "No renames could be generated (the config may be malformed). Open “Edit survey content” and change the names by hand."));
          }
          if (remainingDuplicates?.length) {
            throw new Error(tr(`仍有 ${remainingDuplicates.length} 组重复 id，请手动处理：${remainingDuplicates.map((d) => d.name).join(', ')}`, `${remainingDuplicates.length} groups of duplicate ids remain, please fix by hand: ${remainingDuplicates.map((d) => d.name).join(', ')}`));
          }
          const result = await updateProjectAdmin(project.id, { survey_config: fixed });
          // Verify persisted config no longer has duplicates
          const savedConfig = result.project?.survey_config || fixed;
          const still = findDuplicateQuestionNames(savedConfig);
          if (still.length) {
            throw new Error(tr('数据库返回的配置仍有重复 id，请检查权限或稍后重试。', "The config returned by the database still has duplicate ids. Check permissions or try again later."));
          }
          showSnack(tr(`已修复并保存 ${renames.length} 个重复 id`, `Fixed and saved ${renames.length} duplicate ids`));
          await load();
        } catch (err) {
          showSnack(err.message, 'error');
        } finally {
          setRepairingId(null);
        }
      },
    });
  };

  const runCopy = async (project) => {
    setCopyState({ project, status: 'copying', progress: null });
    try {
      const result = await copyProjectToAdmin(project.id, {
        onProgress: (progress) => setCopyState((s) => (s ? { ...s, progress } : s)),
      });
      setCopyState({ project, status: 'done', result });
      load();
    } catch (err) {
      setCopyState({ project, status: 'error', error: err.message || String(err) });
    }
  };

  const openCopyInBuilder = (projectId) => {
    setActiveProject(projectId);
    navigate('/admin');
  };

  const handleDelete = (project) => {
    setConfirmDialog({
      title: tr('删除项目', "Delete project"),
      message: tr(`确认删除项目 "${project.name}" 吗？此操作不可恢复。`, `Delete project "${project.name}"? This cannot be undone.`),
      confirmLabel: tr('删除', "Delete"),
      confirmColor: 'error',
      onConfirm: async () => {
        setConfirmDialog(null);
        try {
          if (isR2Configured() && project.user_id) {
            try {
              const listed = await listImagesFromR2(projectImagePrefix(project));
              if (listed.success && listed.images.length > 0) {
                const prefix = projectImagePrefix(project);
                await deleteImagesFromR2(
                  listed.images.map((img) => img.key),
                  { allowedPrefix: prefix },
                );
              }
            } catch (cleanupErr) {
              console.warn('Project image cleanup failed:', cleanupErr);
            }
          }
          await deleteProjectAdmin(project.id);
          showSnack(tr('已删除', "Deleted"));
          load();
        } catch (err) {
          showSnack(err.message, 'error');
        }
      },
    });
  };

  return (
    <Box>
      <Stack direction="row" spacing={2} sx={{ mb: 2 }} alignItems="center">
        <Typography variant="h6">{tr("项目概览", "Projects")}</Typography>
        <Box flex={1} />
        <Chip
          clickable
          color={schemeOnly ? 'primary' : 'default'}
          variant={schemeOnly ? 'filled' : 'outlined'}
          label={tr(`只看上传页面（SP-Scheme）项目 ${schemeCount}`, `Only uploaded-page (SP-Scheme) projects ${schemeCount}`)}
          onClick={() => { setSchemeOnly((v) => !v); setPage(0); }}
        />
        <Button startIcon={<Refresh />} onClick={load} disabled={loading}>
          {tr("刷新", "Refresh")}
        </Button>
      </Stack>

      {projectsWithDupIds.length > 0 && (
        <Alert severity="error" sx={{ mb: 2 }}>
          <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
            {tr("发现 ", "Found ")}{projectsWithDupIds.length}{tr(" 个项目存在重复题目 ID", " projects with duplicate question IDs")}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            {tr("同名题目会导致答卷互相覆盖。可在对应行点击「修复重复 ID」。已收数据无法按副本自动拆分。", "Questions with the same name overwrite each other's answers. Click “Fix duplicate IDs” on the row. Data already collected cannot be split by copy automatically.")}
          </Typography>
          {projectsWithDupIds.slice(0, 8).map(({ project, dups }) => (
            <Typography key={project.id} variant="caption" display="block">
              • {project.name || project.id}{tr("：", ": ")}{dups.map((d) => `${d.name}×${d.count}`).join(', ')}
            </Typography>
          ))}
          {projectsWithDupIds.length > 8 && (
            <Typography variant="caption">{tr("…还有 ", "…and ")}{projectsWithDupIds.length - 8}{tr(" 个", " more")}</Typography>
          )}
        </Alert>
      )}

      {!listComplete && !loading && !loadError && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {tr("图片数和 SP-Scheme 列需要先在 Supabase 运行 supabase/admin_project_overview.sql。项目列表本身可以正常用。", "Image counts and the SP-Scheme column need supabase/admin_project_overview.sql run in Supabase first. The project list itself works.")}
        </Alert>
      )}
      {openingId && (
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
          {tr("正在读取项目 ", "Reading projects ")}{openingId}…
        </Typography>
      )}

      {loading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
          <CircularProgress />
        </Box>
      ) : loadError ? (
        <Alert severity="error" action={<Button color="inherit" size="small" onClick={load}>{tr("重试", "Retry")}</Button>}>
          {tr("项目列表没加载出来：", "The project list did not load: ")}{loadError}
        </Alert>
      ) : (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'grey.50' } }}>
                <TableCell>{tr("项目名称", "Project name")}</TableCell>
                <TableCell>SP-Scheme</TableCell>
                <TableCell>{tr("描述", "Description")}</TableCell>
                <TableCell>{tr("用户 ID", "User ID")}</TableCell>
                <TableCell>{tr("来源模板", "Source template")}</TableCell>
                <TableCell align="center">{tr("图片", "Images")}</TableCell>
                <TableCell>{tr("最后更新", "Last updated")}</TableCell>
                <TableCell align="center">{tr("操作", "Actions")}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {visibleProjects.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                    {tr("暂无项目数据", "No project data")}
                  </TableCell>
                </TableRow>
              )}
              {pageProjects.map(p => {
                const dups = findDuplicateQuestionNames(p.config);
                const scheme = schemeInfo[p.id];
                return (
                <TableRow key={p.id} hover>
                  <TableCell>
                    <Link
                      href={projectSurveyPath(p.id)}
                      target="_blank"
                      rel="noopener noreferrer"
                      underline="hover"
                      variant="body2"
                      fontWeight={600}
                      display="inline-flex"
                      alignItems="center"
                      gap={0.5}
                    >
                      {p.name || tr('未命名', "Untitled")}
                      <OpenInNew sx={{ fontSize: 14 }} />
                    </Link>
                    <Typography variant="caption" color="text.secondary" display="block">{p.id}</Typography>
                    {p.metadata?.copiedFrom?.projectId && (
                      <Tooltip title={tr(`复制自「${p.metadata.copiedFrom.projectName || p.metadata.copiedFrom.projectId}」（${p.metadata.copiedFrom.projectId}）`, `Copied from “${p.metadata.copiedFrom.projectName || p.metadata.copiedFrom.projectId}” (${p.metadata.copiedFrom.projectId})`)}>
                        <Chip size="small" color="info" variant="outlined" label={tr("副本", "Copy")} sx={{ mt: 0.5, mr: 0.5 }} />
                      </Tooltip>
                    )}
                    {dups.length > 0 && (
                      <Chip
                        size="small"
                        color="error"
                        label={tr(`重复ID ${dups.length}`, `Duplicate IDs ${dups.length}`)}
                        sx={{ mt: 0.5 }}
                      />
                    )}
                  </TableCell>
                  <TableCell>
                    {scheme ? (
                      <Tooltip title={scheme.kind ? tr(`${SP_SCHEME_KIND_LABELS[scheme.kind].hint} 点击查看诊断。`, `${SP_SCHEME_KIND_LABELS[scheme.kind].hint} Click to see the diagnosis.`) : tr('点击查看诊断。', "Click to see the diagnosis.")}>
                        <Stack spacing={0.5} alignItems="flex-start">
                          <Chip
                            size="small"
                            clickable
                            color={scheme.kind ? SP_SCHEME_KIND_LABELS[scheme.kind].color : 'error'}
                            label={scheme.kind ? SP_SCHEME_KIND_LABELS[scheme.kind].label : tr('页面未发布', "Page not published")}
                            onClick={() => withFullProject(p, (full) => setDiagnosisTarget({ project: full, autoDownload: false }))}
                          />
                          {scheme.draftDiffers && <Chip size="small" variant="outlined" color="warning" label={tr("草稿未发布", "Draft not published")} />}
                          {scheme.problems > 0 && (
                            <Typography variant="caption" color="warning.main">{scheme.problems}{tr(" 项要看", " issues")}</Typography>
                          )}
                        </Stack>
                      </Tooltip>
                    ) : (
                      <Typography variant="caption" color="text.secondary">—</Typography>
                    )}
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" noWrap sx={{ maxWidth: 200 }}>
                      {p.description || '—'}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="caption">{p.user_id || '—'}</Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="caption">{p.template_id || '—'}</Typography>
                  </TableCell>
                  <TableCell align="center">
                    <Chip
                      size="small"
                      variant="outlined"
                      color={(projectImageCount(p) || 0) > 0 ? 'success' : 'default'}
                      label={projectImageCount(p) == null ? '…' : tr(`${projectImageCount(p)} 张`, `${projectImageCount(p)}`)}
                    />
                  </TableCell>
                  <TableCell>
                    <Typography variant="caption" sx={{ whiteSpace: 'nowrap' }}>
                      {p.updated_at ? new Date(p.updated_at).toLocaleString(tr('zh-CN', 'en-US'), { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '—'}
                    </Typography>
                  </TableCell>
                  <TableCell align="center">
                    <Stack direction="row" spacing={0.5} justifyContent="center">
                      {dups.length > 0 && (
                        <Tooltip title={tr("修复重复题目 ID", "Fix duplicate question IDs")}>
                          <Button
                            size="small"
                            color="warning"
                            variant="outlined"
                            disabled={repairingId === p.id}
                            onClick={() => withFullProject(p, handleRepairDuplicates)}
                          >
                            {repairingId === p.id ? tr('修复中…', "Fixing…") : tr('修复重复ID', "Fix duplicate IDs")}
                          </Button>
                        </Tooltip>
                      )}
                      <Tooltip title={tr("复制项目（复制一份到你名下，原项目不会被改动）", "Copy project (a copy goes to your account; the original is not changed)")}>
                        <IconButton
                          size="small"
                          color="primary"
                          aria-label={tr(`复制项目：${p.name || p.id}`, `Copy project: ${p.name || p.id}`)}
                          onClick={() => setCopyState({ project: p, status: 'confirm' })}
                        >
                          <LibraryAdd fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title={tr("预览调查", "Preview survey")}>
                        <IconButton size="small" color="primary"
                          onClick={() => withFullProject(p, (full) => { setPreviewTarget(full); setPreviewOpen(true); })}>
                          <Preview fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title={tr("打开问卷", "Open survey")}>
                        <IconButton
                          size="small"
                          color="success"
                          component="a"
                          href={projectSurveyPath(p.id)}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <OpenInNew fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title={tr("复制链接", "Copy link")}>
                        <IconButton size="small" onClick={() => handleCopySurveyLink(p.id)}>
                          <ContentCopy fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title={tr("结果分析", "Results")}>
                        <IconButton
                          size="small"
                          color="primary"
                          aria-label={tr(`查看结果分析：${p.name || p.id}`, `View results: ${p.name || p.id}`)}
                          onClick={() => withFullProject(p, setResultsTarget)}
                        >
                          <Assessment fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      {(p.overview?.site?.hasHtml || p.overview?.publishedSite?.hasHtml || p.config?.spSite?.html || p.publishedConfig?.spSite?.html) && (
                        <Tooltip title={tr("下载用户上传的页面、图片和诊断（ZIP）", "Download the user's uploaded page, images and diagnosis (ZIP)")}>
                          <IconButton
                            size="small"
                            color="primary"
                            aria-label={tr(`下载上传文件：${p.name || p.id}`, `Download uploads: ${p.name || p.id}`)}
                            onClick={() => withFullProject(p, (full) => setDiagnosisTarget({ project: full, autoDownload: true }))}
                          >
                            <CloudDownload fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      )}
                      <Tooltip title={tr("管理图片", "Manage images")}>
                        <IconButton size="small" color="info"
                          onClick={() => withFullProject(p, (full) => { setImagesTarget(full); setImagesOpen(true); })}>
                          <PhotoLibrary fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title={tr("编辑调查内容", "Edit survey content")}>
                        <IconButton size="small" color="secondary"
                          onClick={() => withFullProject(p, (full) => { setConfigTarget(full); setConfigOpen(true); })}>
                          <EditNote fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title={tr("编辑元数据", "Edit metadata")}>
                        <IconButton size="small" onClick={() => withFullProject(p, (full) => { setEditTarget(full); setEditOpen(true); })}>
                          <Edit fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title={tr("删除", "Delete")}>
                        <IconButton size="small" color="error" onClick={() => handleDelete(p)}>
                          <Delete fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    </Stack>
                  </TableCell>
                </TableRow>
                );
              })}
            </TableBody>
          </Table>
          {visibleProjects.length > 0 && (
            <TablePagination
              component="div"
              count={visibleProjects.length}
              page={safePage}
              onPageChange={(_, next) => setPage(next)}
              rowsPerPage={rowsPerPage}
              rowsPerPageOptions={[50, 100, 200]}
              onRowsPerPageChange={(e) => { setRowsPerPage(Number(e.target.value)); setPage(0); }}
              labelRowsPerPage={tr("每页", "Per page")}
              labelDisplayedRows={({ from, to, count }) => tr(`${from}–${to}，共 ${count} 个项目`, `${from}–${to} of ${count} projects`)}
            />
          )}
        </TableContainer>
      )}

      <EditProjectDialog
        project={editTarget}
        open={editOpen}
        onClose={() => setEditOpen(false)}
        onSaved={() => { load(); showSnack(tr('保存成功', "Saved")); }}
      />

      <AdminProjectResultsDialog project={resultsTarget} onClose={() => setResultsTarget(null)} />
      {diagnosisTarget && (
        <AdminSpSchemeDiagnosisDialog
          project={diagnosisTarget.project}
          autoDownload={diagnosisTarget.autoDownload}
          onClose={() => setDiagnosisTarget(null)}
        />
      )}

      <ProjectCopyDialog
        state={copyState}
        onCancel={() => setCopyState(null)}
        onConfirm={() => runCopy(copyState.project)}
        onOpen={openCopyInBuilder}
      />

      <ProjectSurveyBuilderDialog
        project={configTarget}
        open={configOpen}
        onClose={() => setConfigOpen(false)}
        onSaved={() => { load(); showSnack(tr('调查内容已保存', "Survey content saved")); }}
      />

      <ProjectPreviewDialog
        project={previewTarget}
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
      />

      <ProjectImagesDialog
        project={imagesTarget}
        open={imagesOpen}
        onClose={() => setImagesOpen(false)}
        onSaved={(opts) => { load(); if (!opts?.silent) showSnack(tr('项目图片已更新', "Project images updated")); }}
      />

      <Snackbar
        open={snack.open}
        autoHideDuration={3000}
        onClose={() => setSnack(s => ({ ...s, open: false }))}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert severity={snack.sev} onClose={() => setSnack(s => ({ ...s, open: false }))}>
          {snack.msg}
        </Alert>
      </Snackbar>

      <ConfirmDialog
        open={Boolean(confirmDialog)}
        title={confirmDialog?.title}
        message={confirmDialog?.message}
        confirmLabel={confirmDialog?.confirmLabel}
        confirmColor={confirmDialog?.confirmColor || 'error'}
        onConfirm={() => confirmDialog?.onConfirm?.()}
        onCancel={() => setConfirmDialog(null)}
      />
    </Box>
  );
}

// ─── Skill Management Tab ──────────────────────────────────────────────────────

function SkillManagement() {
  const navigate = useNavigate();
  const [review, setReview] = useState(null);
  const mobile = useMediaQuery('(max-width:600px)');
  const openReview = async (skill) => {
    setReview({ skill, media: [], loading: true });
    try {
      const pool = await listPreviewMedia();
      const count = skill.defaultConfig?.mediaCount ?? 1;
      const media = count === 0 ? [] : pickPreviewMedia(pool, skill.defaultConfig?.mediaType || 'image', count);
      setReview((current) => current?.skill.id === skill.id ? { skill, media, loading: false } : current);
    } catch {
      setReview((current) => current?.skill.id === skill.id ? { skill, media: [], loading: false } : current);
    }
  };
  const [skills, setSkills] = useState([]);
  const [loading, setLoading] = useState(false);
  const [snack, setSnack] = useState({ open: false, msg: '', sev: 'success' });
  const [confirmDialog, setConfirmDialog] = useState(null);
  const showSnack = (msg, sev = 'success') => setSnack({ open: true, msg, sev });

  const load = useCallback(async () => {
    setLoading(true);
    setSkills(await listSubmittedSkills());
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleApprove = async (id, value) => {
    try {
      await updateSkill(id, { is_approved: value });
      showSnack(value ? tr('已批准 Skill', "Skill approved") : tr('已撤销批准', "Approval withdrawn"));
      load();
    } catch (err) { showSnack(err.message, 'error'); }
  };

  const handleDelete = (id, name) => {
    setConfirmDialog({
      title: tr('删除 Skill', "Delete Skill"),
      message: tr(`确认删除 Skill "${name}" 吗？`, `Delete Skill "${name}"?`),
      confirmLabel: tr('删除', "Delete"),
      confirmColor: 'error',
      onConfirm: async () => {
        setConfirmDialog(null);
        try {
          await deleteSkill(id);
          showSnack(tr('已删除', "Deleted"));
          load();
        } catch (err) { showSnack(err.message, 'error'); }
      },
    });
  };

  return (
    <Box>
      <Stack direction="row" spacing={2} sx={{ mb: 2 }} alignItems="center">
        <Typography variant="h6">{tr("自定义交互审核", "Custom interaction review")}</Typography>
        <Box flex={1} />
        <Button variant="outlined" onClick={() => navigate('/skills')}>{tr("我的自定义交互", "My custom interactions")}</Button>
        <Button startIcon={<Refresh />} onClick={load} disabled={loading}>{tr("刷新", "Refresh")}</Button>
      </Stack>
      {loading ? <CircularProgress /> : (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'grey.50' } }}>
                <TableCell>{tr("名称", "Name")}</TableCell>
                <TableCell>{tr("提交者", "Submitter")}</TableCell>
                <TableCell align="center">{tr("状态", "Status")}</TableCell>
                <TableCell align="center">{tr("公开", "Public")}</TableCell>
                <TableCell>{tr("提交时间", "Submitted")}</TableCell>
                <TableCell align="center">{tr("操作", "Actions")}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {skills.length === 0 && (
                <TableRow><TableCell colSpan={6} align="center" sx={{ py: 4, color: 'text.secondary' }}>{tr("暂无待审核自定义交互", "No custom interactions waiting for review")}</TableCell></TableRow>
              )}
              {skills.map((s) => {
                const status = getSkillStatus(s);
                return (
                <TableRow key={s.id} hover>
                  <TableCell>
                    <Typography variant="body2" fontWeight={600}>{s.name}</Typography>
                    <Typography variant="caption" color="text.secondary">{s.id}</Typography>
                  </TableCell>
                  <TableCell>{s.submitter_email || '—'}</TableCell>
                  <TableCell align="center">
                    <Chip
                      size="small"
                      label={status === 'approved' ? tr('已公开', "Public") : tr('待审核', "Pending")}
                      color={status === 'approved' ? 'success' : 'warning'}
                    />
                  </TableCell>
                  <TableCell align="center">
                    <Switch size="small" checked={!!s.is_approved} onChange={(e) => handleApprove(s.id, e.target.checked)} color="success" />
                  </TableCell>
                  <TableCell>
                    <Typography variant="caption">
                      {s.submittedAt ? new Date(s.submittedAt).toLocaleDateString(tr('zh-CN', 'en-US')) : '—'}
                    </Typography>
                  </TableCell>
                  <TableCell align="center">
                    <Tooltip title={tr("试答、分析与输出检查", "Test answers, analysis and output check")}><IconButton aria-label={tr(`审核预览：${s.name}`, `Review preview: ${s.name}`)} onClick={() => openReview(s)} sx={{ minWidth: 44, minHeight: 44 }}><Preview fontSize="small" /></IconButton></Tooltip>
                    <IconButton size="small" color="error" onClick={() => handleDelete(s.id, s.name)}><Delete fontSize="small" /></IconButton>
                  </TableCell>
                </TableRow>
              );})}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      <Dialog open={!!review} onClose={() => setReview(null)} maxWidth="md" fullWidth fullScreen={mobile}>
        <DialogTitle>{tr("审核预览：", "Review preview: ")}{review?.skill.name}</DialogTitle>
        <DialogContent dividers>
          {review && <>
            <Typography variant="body2" sx={{ mb: 1 }}>{tr("版本 ", "Version ")}{review.skill.currentRevision || 1} · {review.skill.description}</Typography>
            <Alert severity="info" sx={{ mb: 2 }}>{tr("检查交互能否完成、手机是否可操作，以及试答是否进入正确的分析与导出。试答不会保存为正式答卷。", "Check that the interaction can be completed, works on a phone, and that test answers reach the right analysis and export. Test answers are not saved as real responses.")}</Alert>
            {(!review.skill.contractVersion || review.skill.resultSchema?.length !== 1) && <Alert severity="warning" sx={{ mb: 2 }}>{tr("旧版输出协议：保留读取兼容。发布新修订时应使用一个标准结果字段。", "Legacy output protocol: still read for compatibility. New revisions should use one standard result field.")}</Alert>}
            {!!review.skill.exampleAnswer && !checkAnswerAgainstResultSchema(review.skill.exampleAnswer, review.skill.resultSchema, review.skill.defaultConfig).fields.every((f) => f.ok)
              && <Alert severity="warning" sx={{ mb: 2 }}>{tr("保存的示例答案未通过当前输出检查，请核对字段设置和实际试答。", "The saved sample answer fails the current output check. Check the field settings and a real test answer.")}</Alert>}
            {review.loading ? <CircularProgress /> : <SkillPreviewPanel key={review.skill.id} skill={review.skill} images={review.media} />}
          </>}
        </DialogContent>
        <DialogActions><Button onClick={() => setReview(null)}>{tr("关闭", "Close")}</Button></DialogActions>
      </Dialog>
      <Snackbar open={snack.open} autoHideDuration={3000} onClose={() => setSnack((x) => ({ ...x, open: false }))}>
        <Alert severity={snack.sev}>{snack.msg}</Alert>
      </Snackbar>

      <ConfirmDialog
        open={Boolean(confirmDialog)}
        title={confirmDialog?.title}
        message={confirmDialog?.message}
        confirmLabel={confirmDialog?.confirmLabel}
        confirmColor={confirmDialog?.confirmColor || 'error'}
        onConfirm={() => confirmDialog?.onConfirm?.()}
        onCancel={() => setConfirmDialog(null)}
      />
    </Box>
  );
}

// ─── Live Surveys Management ─────────────────────────────────────────────────

function LiveSurveyManagement() {
  const [listings, setListings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');
  const [snack, setSnack] = useState({ open: false, msg: '', sev: 'success' });
  const [confirmDialog, setConfirmDialog] = useState(null);
  const showSnack = (msg, sev = 'success') => setSnack({ open: true, msg, sev });

  const load = useCallback(async () => {
    setLoading(true);
    setListings(await listAllLiveSurveys());
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const reviewerEmail = async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      return user?.email || null;
    } catch {
      return null;
    }
  };

  const handleApprove = async (id) => {
    try {
      await approveLiveListing(id, await reviewerEmail());
      showSnack(tr('已批准 / 已应用时间窗', "Approved / time window applied"));
      load();
    } catch (err) { showSnack(err.message, 'error'); }
  };

  const handleRevoke = (id, title) => {
    setConfirmDialog({
      title: tr('撤销 Live 上架', "Withdraw from Live"),
      message: tr(`撤销 Live 上架「${title}」？参与者直链在窗口外也会被关闭。`, `Withdraw “${title}” from Live? Direct participant links are also closed outside the window.`),
      confirmLabel: tr('撤销', "Withdraw"),
      confirmColor: 'warning',
      onConfirm: async () => {
        setConfirmDialog(null);
        try {
          await revokeLiveListing(id, 'Revoked by admin', await reviewerEmail());
          showSnack(tr('已撤销', "Withdrawn"));
          load();
        } catch (err) { showSnack(err.message, 'error'); }
      },
    });
  };

  const handleShowOnLive = async (id, value) => {
    try {
      await updateLiveListing(id, { show_on_live: value });
      showSnack(value ? tr('已显示在 Live 页', "Shown on the Live page") : tr('已从 Live 页隐藏', "Hidden from the Live page"));
      load();
    } catch (err) { showSnack(err.message, 'error'); }
  };

  const handleDelete = (id, title) => {
    setConfirmDialog({
      title: tr('删除申请记录', "Delete request"),
      message: tr(`永久删除申请记录「${title}」？`, `Permanently delete the request “${title}”?`),
      confirmLabel: tr('删除', "Delete"),
      confirmColor: 'error',
      onConfirm: async () => {
        setConfirmDialog(null);
        try {
          await deleteLiveListing(id);
          showSnack(tr('已删除', "Deleted"));
          load();
        } catch (err) { showSnack(err.message, 'error'); }
      },
    });
  };

  const filtered = listings.filter((l) => {
    const phase = computeLiveStatus(l);
    if (filter === 'pending') return l.status === 'pending' || l.has_pending_window_change;
    if (filter === 'approved') return l.status === 'approved';
    if (filter === 'expired') return l.status === 'approved' && phase === 'closed';
    if (filter === 'revoked') return l.status === 'revoked';
    return true;
  });

  return (
    <Box>
      <Stack direction="row" spacing={2} sx={{ mb: 2 }} alignItems="center" flexWrap="wrap">
        <Typography variant="h6">{tr("Live Surveys 审核", "Live Surveys review")}</Typography>
        <FormControl size="small" sx={{ minWidth: 160 }}>
          <InputLabel>{tr("筛选", "Filter")}</InputLabel>
          <Select value={filter} label={tr("筛选", "Filter")} onChange={(e) => setFilter(e.target.value)}>
            <MenuItem value="all">{tr("全部", "All")}</MenuItem>
            <MenuItem value="pending">{tr("待审核 / 时间窗变更", "Pending / time window change")}</MenuItem>
            <MenuItem value="approved">{tr("已批准", "Approved")}</MenuItem>
            <MenuItem value="expired">{tr("已过期（仍批准）", "Expired (still approved)")}</MenuItem>
            <MenuItem value="revoked">{tr("已撤销", "Withdrawn")}</MenuItem>
          </Select>
        </FormControl>
        <Box flex={1} />
        <Button startIcon={<Refresh />} onClick={load} disabled={loading}>{tr("刷新", "Refresh")}</Button>
      
      </Stack>
      {loading ? <CircularProgress /> : (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'grey.50' } }}>
                <TableCell>{tr("标题", "Title")}</TableCell>
                <TableCell>{tr("项目 ID", "Project ID")}</TableCell>
                <TableCell>{tr("提交者", "Submitter")}</TableCell>
                <TableCell>{tr("在线窗口", "Live window")}</TableCell>
                <TableCell align="center">{tr("状态", "Status")}</TableCell>
                <TableCell align="center">{tr("Live 页", "Live page")}</TableCell>
                <TableCell align="center">{tr("操作", "Actions")}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {filtered.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                    {tr("暂无记录", "No records")}
                  </TableCell>
                </TableRow>
              )}
              {filtered.map((l) => {
                const phase = computeLiveStatus(l);
                return (
                  <TableRow key={l.id} hover>
                    <TableCell>
                      <Typography variant="body2" fontWeight={600}>{l.title}</Typography>
                      <Typography variant="caption" color="text.secondary" display="block">
                        {l.author || '—'} · {l.category}
                      </Typography>
                      {l.has_pending_window_change && (
                        <Chip size="small" color="warning" label={tr("时间窗变更待审", "Time window change pending")} sx={{ mt: 0.5 }} />
                      )}
                    </TableCell>
                    <TableCell>
                      <Typography variant="caption" sx={{ fontFamily: 'monospace' }}>{l.project_id}</Typography>
                    </TableCell>
                    <TableCell>{l.submitter_email || '—'}</TableCell>
                    <TableCell>
                      <Typography variant="caption" display="block">
                        {formatLiveWindow(l.online_start, l.online_end)}
                      </Typography>
                      {l.has_pending_window_change && (
                        <Typography variant="caption" color="warning.main" display="block">
                          {tr("待审: ", "Pending: ")}{formatLiveWindow(l.pending_online_start, l.pending_online_end)}
                        </Typography>
                      )}
                      {l.status === 'approved' && (
                        <Chip
                          size="small"
                          sx={{ mt: 0.5 }}
                          label={phase}
                          color={phase === 'online' ? 'success' : phase === 'upcoming' ? 'info' : 'default'}
                        />
                      )}
                    </TableCell>
                    <TableCell align="center">
                      <Chip
                        size="small"
                        label={l.status}
                        color={l.status === 'approved' ? 'success' : l.status === 'pending' ? 'warning' : 'default'}
                      />
                    </TableCell>
                    <TableCell align="center">
                      <Switch
                        size="small"
                        checked={!!l.show_on_live && l.status === 'approved'}
                        disabled={l.status !== 'approved'}
                        onChange={(e) => handleShowOnLive(l.id, e.target.checked)}
                        color="success"
                      />
                    </TableCell>
                    <TableCell align="center">
                      <Stack direction="row" spacing={0.5} justifyContent="center" flexWrap="wrap">
                        {(l.status === 'pending' || l.has_pending_window_change) && (
                          <Button size="small" variant="contained" color="success" onClick={() => handleApprove(l.id)}>
                            {tr("批准", "Approve")}
                          </Button>
                        )}
                        <Tooltip title={tr("打开问卷", "Open survey")}>
                          <IconButton
                            size="small"
                            component="a"
                            href={`/survey?project=${encodeURIComponent(l.project_id)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <Preview fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        {l.status !== 'revoked' && (
                          <Button size="small" color="warning" onClick={() => handleRevoke(l.id, l.title)}>
                            {tr("撤销", "Withdraw")}
                          </Button>
                        )}
                        <IconButton size="small" color="error" onClick={() => handleDelete(l.id, l.title)}>
                          <Delete fontSize="small" />
                        </IconButton>
                      </Stack>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      <Snackbar open={snack.open} autoHideDuration={3000} onClose={() => setSnack((x) => ({ ...x, open: false }))}>
        <Alert severity={snack.sev}>{snack.msg}</Alert>
      </Snackbar>

      <ConfirmDialog
        open={Boolean(confirmDialog)}
        title={confirmDialog?.title}
        message={confirmDialog?.message}
        confirmLabel={confirmDialog?.confirmLabel}
        confirmColor={confirmDialog?.confirmColor || 'error'}
        onConfirm={() => confirmDialog?.onConfirm?.()}
        onCancel={() => setConfirmDialog(null)}
      />
    </Box>
  );
}

// ─── Main AdminDashboard Page ────────────────────────────────────────────────

/** Red bar above the tabs when the free models are about to turn themselves off (7 days) or already did. */
function FreeModelExpiryBar({ onOpen }) {
  const [ending, setEnding] = useState(null);
  useEffect(() => {
    let cancel = false;
    getAssistantSubsidy()
      .then((data) => { if (!cancel) setEnding(freeModelExpiry(data?.settings)); })
      .catch(() => {});
    return () => { cancel = true; };
  }, []);
  if (!ending) return null;
  return (
    <Alert
      severity={ending.state === 'expired' ? 'error' : 'warning'}
      sx={{ mb: 2 }}
      action={<Button color="inherit" size="small" onClick={onOpen}>{tr('去设置', 'Open')}</Button>}
    >
      {ending.state === 'expired'
        ? tr('免费模型已经自动关闭：没有自己 key 的用户现在用不了 AI。', 'The free models have turned off: users without their own key cannot use the AI now.')
        : tr(`免费模型还有 ${ending.daysLeft} 天自动关闭，到期后没有自己 key 的用户就用不了 AI。`, `The free models turn off in ${ending.daysLeft} days; after that, users without their own key cannot use the AI.`)}
    </Alert>
  );
}

export default function AdminDashboard() {
  useLanguageRefresh();
  const navigate = useNavigate();
  const [tab, setTab]           = useState(0);
  const [checking, setChecking] = useState(true);
  const [isAdmin, setIsAdmin]   = useState(false);
  const [checkAttempt, setCheckAttempt] = useState(0);
  const [checkError, setCheckError] = useState('');

  useEffect(() => {
    let cancel = false;
    setChecking(true);
    setCheckError('');
    const timer = setTimeout(() => {
      if (cancel) return;
      setCheckError(tr('数据库正忙，暂时无法确认管理员身份。请稍后再试。', "The database is busy and cannot confirm admin access right now. Please try again later."));
      setChecking(false);
    }, 12000);
    checkIsAdmin().then(ok => {
      if (cancel) return;
      clearTimeout(timer);
      setIsAdmin(ok);
      setCheckError('');
      setChecking(false);
    }).catch(() => {
      if (cancel) return;
      clearTimeout(timer);
      setCheckError(tr('数据库正忙，暂时无法确认管理员身份。请稍后再试。', "The database is busy and cannot confirm admin access right now. Please try again later."));
      setChecking(false);
    });
    return () => {
      cancel = true;
      clearTimeout(timer);
    };
  }, [checkAttempt]);

  if (checking) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh' }}>
        <CircularProgress />
      </Box>
    );
  }

  if (checkError) {
    return (
      <Container maxWidth="sm" sx={{ mt: 8 }}>
        <Alert severity="warning">{checkError}</Alert>
        <Button sx={{ mt: 2 }} onClick={() => setCheckAttempt((n) => n + 1)}>{tr("重试", "Retry")}</Button>
      </Container>
    );
  }

  if (!isAdmin) {
    return (
      <Container maxWidth="sm" sx={{ mt: 8 }}>
        <Alert severity="error">
          {tr("您没有管理员权限，无法访问此页面。", "You do not have admin access to this page.")}
        </Alert>
        <Button sx={{ mt: 2 }} startIcon={<ArrowBack />} onClick={() => navigate('/admin')}>
          {tr("返回管理面板", "Back to the admin panel")}
        </Button>
      </Container>
    );
  }

  return (
    <AdminShell
      title={tr("平台管理", "Platform admin")}
      backTo="/admin"
      maxWidth="xl"
      actions={(
        <>
          <RegionSwitcher variant="public" />
          <Tooltip title={tr("返回首页", "Back to homepage")}>
            <IconButton onClick={() => navigate('/')} size="small">
              <Home />
            </IconButton>
          </Tooltip>
        </>
      )}
    >
      <Box sx={{ mx: { xs: -2, sm: -3 }, mt: { xs: -2, sm: -3 }, mb: 2 }}>
        <Tabs
          value={tab}
          onChange={(_, v) => setTab(v)}
          sx={{ borderBottom: 1, borderColor: 'divider', bgcolor: 'background.paper', px: { xs: 1, sm: 2 } }}
          variant="scrollable"
          scrollButtons="auto"
        >
          <Tab label={tr("平台增长", "Platform growth")} />
          <Tab label={tr("用户", "Users")} />
          <Tab label={tr("模板与论文", "Templates & papers")} />
          <Tab label={tr("用户建议", "User feedback")} />
          <Tab label={tr("模板管理", "Templates")} />
          <Tab label={tr("项目概览", "Projects")} />
          <Tab label={tr("预览媒体库", "Preview media library")} />
          <Tab label={tr("自定义交互审核", "Custom interaction review")} />
          <Tab label="Live Surveys" />
          <Tab label={tr("论文库", "Paper library")} />
          <Tab label="Survey Design" />
          <Tab label="SP-Bench" />
          <Tab label="News" />
          <Tab label={tr("免费模型", "Free models")} />
          <Tab label={tr("Doc / News 审核", "Doc / News review")} />
        </Tabs>
      </Box>
      <FreeModelExpiryBar onOpen={() => setTab(13)} />
      {tab === 0 && <SiteGrowthSection onOpenFreeModel={() => setTab(13)} onOpenFeedback={() => setTab(3)} />}
      {tab === 1 && <AdminUsersSection />}
      {tab === 2 && <LibraryUsage />}
      {tab === 3 && <SiteFeedbackManagement />}
      {tab === 4 && <TemplateManagement />}
      {tab === 5 && <ProjectOverview />}
      {tab === 6 && <PreviewMediaLibraryManagement />}
      {tab === 7 && <SkillManagement />}
      {tab === 8 && <LiveSurveyManagement />}
      {tab === 9 && <ResearchDeepSearch />}
      {tab === 10 && <SurveyDesignRequestManagement />}
      {tab === 11 && <SpBenchManagement />}
      {tab === 12 && <NewsManagement />}
      {tab === 13 && <SharedAssistantSubsidy />}
      {tab === 14 && <ContentSubmissionManagement />}
    </AdminShell>
  );
}
