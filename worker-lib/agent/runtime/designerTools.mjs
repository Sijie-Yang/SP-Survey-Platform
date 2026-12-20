import { DESIGN_CAPABILITIES } from '../../designProtocol.mjs';
import {
  applyProjectOperations,
  getDraft,
  publishProject,
  rollbackProject,
  listRestorableVersions,
  saveDraft,
  setProjectPublicSlug,
  updateProjectMeta,
} from '../projectHandlers.mjs';
import { copyOwnStudy, studyDataDownload, studyTaskProgress, loadOwned, mediaEntryKey, readMediaLibrary, saveMediaLibrary } from '../projectLifecycle.mjs';
import { COPY_STUDY_DESCRIPTION, COPY_STUDY_PARAMETERS, COPY_STUDY_TOOL } from '../studyCopy.mjs';
import { DATA_DOWNLOAD_DESCRIPTION, DATA_DOWNLOAD_PARAMETERS, DATA_DOWNLOAD_TOOL } from '../dataDownload.mjs';
import { TASK_PROGRESS_DESCRIPTION, TASK_PROGRESS_PARAMETERS, TASK_PROGRESS_TOOL } from '../taskProgress.mjs';
import { deletePrefixMedia } from '../r2AgentMedia.mjs';
import { normalizeOperationsArg, validateSurveyConfig } from '../../designProtocol.mjs';
import {
  PLATFORM_SCHEMA,
  PLATFORM_SCHEMA_HASH,
  QUESTION_TYPE_IDS,
} from '../../platformSchema.generated.mjs';
import {
  applyToolContract,
  capabilityHasContent,
  classifySubmitDraftError,
  expandSurveyConfigForTools,
  publicOperationContracts,
  questionsCapabilitySchema,
  SLIDER_DIMENSION_CONTRACT,
} from './applySchema.mjs';
import { summarizeSurveyConfig } from './generateGoals.mjs';
import { modeToolError } from './modes.mjs';
import {
  getGenerationContract,
  getPresetSkillContract,
  listGenerationContracts,
  listPresetSkillContracts,
  settingsCapabilityCatalog,
  GENERATION_CONTRACT_VERSION,
} from '../../generationContracts.mjs';
import { draftCatalog, pickQuestion } from './toolArgs.mjs';
import { evaluateSurveyContract } from '../../answerability.mjs';
import {
  SET_COMPLETION_CODE_DESCRIPTION,
  SET_COMPLETION_CODE_PARAMETERS,
  SET_COMPLETION_CODE_TOOL,
  setCompletionCode,
} from '../completionCodeSetting.mjs';
import {
  PUBLISH_DESCRIPTION,
  PUBLISH_PARAMETERS,
  PUBLISH_TOOL,
  STUDY_SETTINGS_DESCRIPTION,
  STUDY_SETTINGS_PARAMETERS,
  STUDY_SETTINGS_TOOL,
  publishStudy,
  updateStudySettings,
} from '../studyActions.mjs';
import {
  MEDIA_ORGANIZE_DESCRIPTION,
  MEDIA_ORGANIZE_PARAMETERS,
  MEDIA_ORGANIZE_TOOL,
  organizeMedia,
} from '../mediaOrganize.mjs';
import {
  MEDIA_DELETE_DESCRIPTION,
  MEDIA_DELETE_PARAMETERS,
  MEDIA_DELETE_TOOL,
  deleteMedia,
  deletionPreview,
} from '../mediaDelete.mjs';
import {
  RESTORE_VERSION_DESCRIPTION,
  RESTORE_VERSION_PARAMETERS,
  RESTORE_VERSION_TOOL,
  restorePreview,
  restoreVersion,
} from '../versionRestore.mjs';
import {
  RECRUITMENT_DESCRIPTION,
  RECRUITMENT_PARAMETERS,
  RECRUITMENT_TOOL,
  SHORT_LINK_DESCRIPTION,
  SHORT_LINK_PARAMETERS,
  SHORT_LINK_TOOL,
  setRecruitment,
  setShortLink,
} from '../recruitmentActions.mjs';

function skillsCapabilitySchema(skillId) {
  const guide = DESIGN_CAPABILITIES.questionTypeGuide?.skillquestion || {};
  if (skillId) {
    const preset = getPresetSkillContract(skillId);
    if (!preset) {
      return {
        skillId,
        found: false,
        skillPresets: listPresetSkillContracts().map((item) => item.skillId),
        note: 'Unknown preset. Load domain=skills without skillId for the catalog.',
      };
    }
    return { found: true, ...preset, generationContractVersion: GENERATION_CONTRACT_VERSION };
  }
  return {
    resultSchemaTypes: guide.resultSchemaTypes || [],
    skillPresets: listPresetSkillContracts(),
    note: guide.note || 'Generate may read these contracts. Do not write skillHtml onto questions.',
    generationContractVersion: GENERATION_CONTRACT_VERSION,
  };
}

function generateOverview() {
  const submit = {
    tool: 'survey_submit_generated_draft',
    required: ['expectedDraftUpdatedAt', 'surveyConfig'],
    surveyConfig: expandSurveyConfigForTools(PLATFORM_SCHEMA),
  };
  return {
    name: DESIGN_CAPABILITIES.name,
    version: DESIGN_CAPABILITIES.version,
    platformSchemaHash: PLATFORM_SCHEMA_HASH,
    questionTypes: QUESTION_TYPE_IDS,
    rules: [
      ...DESIGN_CAPABILITIES.rules.filter((rule) => !/deterministic operations|full surveyConfig replace/i.test(rule)),
      'Generate mode saves only through survey_submit_generated_draft with expectedDraftUpdatedAt and a complete surveyConfig.',
    ],
    submit,
    mediaAssignment: {
      default: 'huggingface_random with empty choices; do not invent media URLs',
    },
    supportMatrix: {
      ...DESIGN_CAPABILITIES.supportMatrix,
      surveyDraft: 'read/write through survey_submit_generated_draft only',
      publishDelete: 'not available in Generate',
    },
    sliderDimensions: SLIDER_DIMENSION_CONTRACT,
    generationContractVersion: GENERATION_CONTRACT_VERSION,
    recommendedVisualTypes: [
      'imagerating', 'imageslidergroup', 'imagepicker', 'imageranking',
      'imagecheckbox', 'imageboolean', 'imageannotation',
      'preset_image_preference_slider', 'preset_best_worst_choice',
    ],
    next: {
      read: {
        tool: 'survey_capabilities',
        args: { domain: 'questions', questionType: 'imageslidergroup' },
        note: 'Query one questionType, fieldGroup, or skillId for the full contract. Repeat queries of the same version are cached.',
      },
    },
  };
}

/**
 * What a saved survey does differently from what was asked for, as the save's own check found it
 * (copies of one question, many images above one answer): `{ fixBeforeReply: [...] }`, or {} when
 * there is nothing. It goes right after the summary so the model does not miss it.
 */

/**
 * Said with every draft read of a study that has an AI page. 2026-12-20: after a page was made
 * three-language, the Assistant read the questions here (titles in one language), decided the
 * translation was only half done and rewrote the page three more times.
 */
export const SP_SITE_CATALOG_NOTE = 'This study has an AI page: the text participants read (screens, buttons, translations, the language switch) lives in the page\'s code, which this read does not show. The titles here are the survey JSON in one language. Never judge from them whether the page has some wording or a language; ask sp_scheme_write_page for a change only when the researcher asks for one.';
export function fixBeforeReply(validation) {
  const found = (Array.isArray(validation?.warnings) ? validation.warnings : [])
    .filter((item) => /^ROUNDS_/.test(String(item?.code || '')))
    .map((item) => item.message);
  return found.length ? { fixBeforeReply: found } : {};
}

function compactQuestionsSchema() {
  const full = questionsCapabilitySchema();
  return {
    questionTypeIds: Object.keys(full.questionTypes || {}),
    fieldGroups: Object.keys(full.questionFieldGroups || {}),
    sliderDimensions: SLIDER_DIMENSION_CONTRACT,
    generationContractVersion: GENERATION_CONTRACT_VERSION,
    types: Object.fromEntries(listGenerationContracts().map((contract) => [contract.type, {
      label: contract.label,
      group: contract.group,
      traits: contract.traits,
      useWhen: contract.useWhen,
      answerOptions: contract.answerOptions,
      editorBlankDefaults: contract.editorBlankDefaults,
      requiredFields: contract.requiredFields,
    }])),
    next: {
      read: {
        tool: 'survey_capabilities',
        args: { domain: 'questions', questionType: '<typeId>' },
      },
    },
  };
}

function domainCapability(domain, assistantMode, query = {}) {
  if (domain === 'survey') {
    return {
      survey: PLATFORM_SCHEMA.entities?.survey,
      page: PLATFORM_SCHEMA.entities?.page,
    };
  }
  if (domain === 'questions') {
    if (query.questionType) {
      return getGenerationContract(query.questionType);
    }
    if (query.fieldGroup && !PLATFORM_SCHEMA.questionFieldGroups?.[query.fieldGroup]) {
      // Not a field group (the model asked for "trial", which is a trait): an empty answer made it ask
      // again. Say which groups exist, and what the word does name.
      const word = query.fieldGroup;
      const withTrait = listGenerationContracts().filter((contract) => (contract.traits || []).includes(word));
      const field = PLATFORM_SCHEMA.questionFields?.[word] || PLATFORM_SCHEMA.questionFields?.[`${word}Count`];
      return {
        fieldGroup: word,
        unknownFieldGroup: true,
        fieldGroups: Object.keys(PLATFORM_SCHEMA.questionFieldGroups || {}),
        ...(withTrait.length ? {
          trait: word,
          types: withTrait.map((contract) => contract.type),
          ...(withTrait[0].media?.[word] ? { meaning: withTrait[0].media[word] } : {}),
        } : {}),
        ...(field ? { field } : {}),
        generationContractVersion: GENERATION_CONTRACT_VERSION,
      };
    }
    if (query.fieldGroup) {
      const fields = PLATFORM_SCHEMA.questionFieldGroups?.[query.fieldGroup] || [];
      const types = Object.entries(PLATFORM_SCHEMA.questionTypes || {})
        .filter(([, definition]) => (definition.fieldGroups || []).includes(query.fieldGroup))
        .map(([id]) => id);
      return {
        fieldGroup: query.fieldGroup,
        fields,
        types,
        fieldSchemas: Object.fromEntries(fields.map((name) => [name, PLATFORM_SCHEMA.questionFields?.[name]])),
        generationContractVersion: GENERATION_CONTRACT_VERSION,
      };
    }
    return assistantMode === 'generate' ? compactQuestionsSchema() : {
      ...questionsCapabilitySchema(),
      generationContractVersion: GENERATION_CONTRACT_VERSION,
      next: { read: { tool: 'survey_capabilities', args: { domain: 'questions', questionType: '<typeId>' } } },
    };
  }
  if (domain === 'media') {
    return {
      imageSelectionMode: ['huggingface_random', 'huggingface_manual'],
      mediaAssignmentMode: ['individual', 'set', 'category'],
      answerOptions: {
        runtime_media_pool: 'imagepicker / imageranking / ratings can keep choices empty when sampling from the project media library.',
        researcher_defined: 'checkbox tags, matrix rows/columns, slider dimensions, and allocation choices must be written by the researcher.',
      },
    };
  }
  if (domain === 'skills') return skillsCapabilitySchema(query.skillId);
  if (domain === 'settings') return settingsCapabilityCatalog();
  if (domain === 'project') return { fields: Object.keys(PLATFORM_SCHEMA.entities?.project?.fields || {}) };
  if (domain === 'operations') {
    if (assistantMode === 'generate') {
      return {
        submit: 'survey_submit_generated_draft',
        required: ['expectedDraftUpdatedAt', 'surveyConfig'],
        allowedOps: ['replaceConfig'],
        surveyConfig: expandSurveyConfigForTools(PLATFORM_SCHEMA),
        note: 'The server wraps surveyConfig as one replaceConfig. Do not send operations.',
      };
    }
    return {
      allowedOps: Object.keys(publicOperationContracts(assistantMode)),
      contracts: publicOperationContracts(assistantMode),
    };
  }
  return null;
}

async function saveReplaceConfig({
  env,
  accessToken,
  scopedId,
  expectedDraftUpdatedAt,
  surveyConfig,
  writerSource,
  ownerUserId,
  generateGoal,
}) {
  const contract = evaluateSurveyContract(surveyConfig, {
    mode: 'generate',
    generateGoal,
    strictAll: true,
  });
  if (!contract.ok) {
    throw modeToolError({
      code: generateGoal ? 'GENERATE_GOAL' : 'UNANSWERABLE_QUESTION',
      path: contract.errors[0]?.path || 'surveyConfig',
      expected: generateGoal ? {
        minPages: generateGoal.minPages,
        requiredCoverage: generateGoal.coverMostTypes,
      } : undefined,
      receivedShape: {
        pageCount: contract.pageCount,
        questionCount: contract.questionCount,
        coveredTypes: contract.coveredTypes,
        issues: contract.errors,
      },
      repairHint: contract.errors.map((item) => item.repairHint || item.reason).join(' '),
      retryAction: 'repair_args',
      message: `Generated survey does not meet the contract: ${contract.errors[0]?.reason || 'goal failed'}`,
    });
  }
  const result = await applyProjectOperations(env, accessToken, scopedId, {
    expectedDraftUpdatedAt,
    operations: [{ op: 'replaceConfig', surveyConfig }],
  }, writerSource, ownerUserId);
  const stats = summarizeSurveyConfig(result.surveyConfig);
  return {
    summary: `Applied ${result.applied?.length || 0} operation(s) and saved`,
    draftUpdatedAt: result.draftUpdatedAt,
    applied: result.applied,
    inverse: result.inverse,
    validation: result.validation,
    surveyConfig: result.surveyConfig,
    pageCount: stats.pageCount,
    questionCount: stats.questionCount,
    types: stats.types,
  };
}

export function createDesignerTools({
  env,
  accessToken,
  projectId,
  getProjectId,
  request,
  writerSource = 'assistant',
  ownerUserId = null,
  assistantMode = 'agent',
  generateGoal = null,
  editorContext = null,
  // survey_publish: `risk()` says whether the researcher is asked to confirm with a button first;
  // `changeFailed()` is true when a change asked for in the same message was not saved.
  publishGate = null,
  // survey_copy_study: who asks (the copy is theirs) and the language its default name is written in.
  userId = null,
  language = '',
} = {}) {
  const currentProjectId = () => getProjectId?.() || projectId;
  const applyContract = applyToolContract({ mode: assistantMode === 'generate' ? 'agent' : assistantMode || 'agent' });
  const submitSchema = expandSurveyConfigForTools(PLATFORM_SCHEMA);
  const capabilityCache = new Map();
  const cacheKey = (query) => JSON.stringify({
    assistantMode,
    hash: PLATFORM_SCHEMA_HASH,
    version: GENERATION_CONTRACT_VERSION,
    ...query,
  });
  const tools = [
    {
      name: 'survey_capabilities',
      description: assistantMode === 'generate'
        ? 'Read generate contracts. Query overview first, then questionType / fieldGroup / skillId for full fields. Repeats of the same version are cached.'
        : 'Read SP-Survey contracts. Query by domain, questionType, fieldGroup, or skillId. Same-version repeats are cached.',
      minPermission: 'ask',
      parameters: {
        type: 'object',
        properties: {
          domain: {
            type: 'string',
            enum: ['overview', 'survey', 'questions', 'media', 'skills', 'settings', 'project', 'operations'],
          },
          questionType: { type: 'string' },
          fieldGroup: { type: 'string' },
          skillId: { type: 'string' },
        },
      },
      async execute(args) {
        // A question type, field group or Skill named without a domain is a question about that one:
        // with "overview" as the fallback the model got the whole overview again for each such call
        // (three to four times a run on production, 2026-12-18) and had to ask once more.
        const domain = args?.domain
          || (args?.questionType || args?.fieldGroup ? 'questions' : (args?.skillId ? 'skills' : 'overview'));
        const query = {
          domain,
          questionType: args?.questionType || '',
          fieldGroup: args?.fieldGroup || '',
          skillId: args?.skillId || '',
        };
        const key = cacheKey(query);
        if (capabilityCache.has(key)) {
          return {
            summary: `Already loaded ${domain} contract for this schema version`,
            cached: true,
            platformSchemaHash: PLATFORM_SCHEMA_HASH,
            generationContractVersion: GENERATION_CONTRACT_VERSION,
            query,
            next: { read: 'Use the earlier result, or query a different questionType / fieldGroup / skillId.' },
          };
        }
        let payload;
        if (domain === 'overview') {
          payload = {
            summary: 'Loaded overview capabilities',
            capabilities: assistantMode === 'generate' ? generateOverview() : DESIGN_CAPABILITIES,
            generateApply: assistantMode === 'generate'
              ? {
                tool: 'survey_submit_generated_draft',
                required: ['expectedDraftUpdatedAt', 'surveyConfig'],
                surveyConfig: submitSchema,
              }
              : undefined,
            platformSchemaHash: PLATFORM_SCHEMA_HASH,
            generationContractVersion: GENERATION_CONTRACT_VERSION,
          };
        } else {
          const schema = domainCapability(domain, assistantMode, query);
          if (!capabilityHasContent(schema)) {
            throw Object.assign(new Error(`No ${domain} capabilities available.`), {
              status: 400,
              code: 'CAPABILITIES_EMPTY',
            });
          }
          payload = {
            summary: `Loaded ${domain} capabilities`,
            schema,
            platformSchemaHash: PLATFORM_SCHEMA_HASH,
            generationContractVersion: GENERATION_CONTRACT_VERSION,
          };
        }
        capabilityCache.set(key, true);
        return payload;
      },
    },
    {
      name: 'survey_get_draft',
      description: 'Read the saved draft catalog or one page/question. view=workingCopy reads unsaved editor fields without saving. Always retain draftUpdatedAt.',
      minPermission: 'ask',
      parameters: {
        type: 'object',
        properties: {
          view: { type: 'string', enum: ['catalog', 'page', 'question', 'full', 'workingCopy'] },
          pageName: { type: 'string' },
          questionName: { type: 'string' },
          source: { type: 'string', enum: ['saved', 'workingCopy'] },
        },
      },
      async execute(args) {
        const scopedId = currentProjectId();
        if (!scopedId) throw new Error('projectId is required');
        const view = args?.view || (args?.questionName ? 'question' : args?.pageName ? 'page' : 'full');
        const source = args?.source || (view === 'workingCopy' ? 'workingCopy' : 'saved');
        if (source === 'workingCopy' || view === 'workingCopy') {
          const copy = editorContext?.workingCopy || null;
          const pageCopy = editorContext?.pageWorkingCopy || null;
          return {
            summary: 'Unsaved editor working copy (not saved; this read does not persist)',
            source: 'workingCopy',
            saved: false,
            draftUpdatedAt: editorContext?.draftUpdatedAt || null,
            pageName: editorContext?.pageName || args?.pageName || '',
            questionName: editorContext?.questionName || args?.questionName || '',
            workingCopy: copy,
            pageWorkingCopy: pageCopy,
          };
        }
        const draft = await getDraft(env, accessToken, scopedId, request, ownerUserId);
        const catalog = draftCatalog(draft.surveyConfig);
        const base = {
          summary: `Draft "${draft.surveyConfig?.title || scopedId}" loaded`,
          projectId: scopedId,
          source: 'saved',
          draftUpdatedAt: draft.draftUpdatedAt,
          validation: draft.validation,
          urls: draft.urls,
          catalog,
          generationContractVersion: GENERATION_CONTRACT_VERSION,
          // An AI page: what participants read lives in the page's code, which this read does not show.
          ...(draft.surveyConfig?.spSite ? { pageNote: SP_SITE_CATALOG_NOTE } : {}),
        };
        if (view === 'catalog') {
          return { ...base, summary: 'Draft catalog loaded', pageCount: catalog.length };
        }
        if (view === 'page') {
          // No page named: the list of pages, so the next call can name one (not an error the researcher then sees as a failed step).
          if (!args?.pageName) return { ...base, summary: 'Draft catalog loaded (no pageName was given: pick one from catalog)', pageCount: catalog.length };
          const page = (draft.surveyConfig?.pages || []).find((item) => item?.name === args.pageName);
          if (!page) throw Object.assign(new Error(`Page not found: ${args.pageName}. Pages: ${catalog.map((item) => item?.pageName).filter(Boolean).slice(0, 30).join(', ')}`), { status: 404 });
          return { ...base, summary: `Page ${args.pageName} loaded`, page };
        }
        if (view === 'question') {
          const found = pickQuestion(draft.surveyConfig, args.pageName, args.questionName);
          if (!found) throw Object.assign(new Error(`Question not found: ${args.questionName}`), { status: 404 });
          return { ...base, summary: `Question ${args.questionName} loaded`, ...found };
        }
        return { ...base, surveyConfig: draft.surveyConfig };
      },
    },
    {
      name: 'survey_validate',
      description: 'Validate a candidate surveyConfig or the current saved draft. Returns target=candidate|currentDraft plus page/question counts.',
      minPermission: 'ask',
      parameters: {
        type: 'object',
        properties: { surveyConfig: { type: 'object' } },
      },
      async execute(args) {
        const hasSurveyConfig = Object.prototype.hasOwnProperty.call(args || {}, 'surveyConfig');
        if (hasSurveyConfig || args?.pages || args?.operations || args?.arguments) {
          const config = args?.surveyConfig;
          if (!config || typeof config !== 'object' || Array.isArray(config) || !Array.isArray(config.pages)) {
            throw modeToolError({
              code: 'VALIDATE_CANDIDATE_INCOMPLETE',
              path: 'surveyConfig',
              message: 'Candidate validation requires a complete surveyConfig object with pages. The current draft was not checked.',
              retryAction: 'repair_args',
              repairHint: 'Resend survey_validate with the full candidate surveyConfig, or omit surveyConfig to check the saved draft.',
            });
          }
          const scopedId = currentProjectId();
          let baseline = null;
          if (scopedId) {
            try {
              const draft = await getDraft(env, accessToken, scopedId, request, ownerUserId);
              baseline = draft.surveyConfig;
            } catch {
              baseline = null;
            }
          }
          const validation = validateSurveyConfig(config, {
            baseline,
            mode: assistantMode,
            generateGoal: assistantMode === 'generate' ? generateGoal : null,
            strictAll: assistantMode === 'generate',
          });
          const stats = summarizeSurveyConfig(config);
          return {
            summary: validation.valid ? 'Candidate is valid' : 'Candidate has errors',
            target: 'candidate',
            pageCount: stats.pageCount,
            questionCount: stats.questionCount,
            types: stats.types,
            identity: {
              title: config.title || '',
              pageNames: (config.pages || []).map((page) => page?.name).filter(Boolean),
            },
            validation,
          };
        }
        const scopedId = currentProjectId();
        if (!scopedId) throw new Error('projectId is required');
        const draft = await getDraft(env, accessToken, scopedId, request, ownerUserId);
        const validation = validateSurveyConfig(draft.surveyConfig, { mode: 'compat' });
        const stats = summarizeSurveyConfig(draft.surveyConfig);
        return {
          summary: validation.valid ? 'Current draft is valid' : 'Current draft has errors',
          target: 'currentDraft',
          pageCount: stats.pageCount,
          questionCount: stats.questionCount,
          types: stats.types,
          identity: {
            title: draft.surveyConfig?.title || '',
            draftUpdatedAt: draft.draftUpdatedAt,
            pageNames: (draft.surveyConfig?.pages || []).map((page) => page?.name).filter(Boolean),
          },
          validation,
        };
      },
    },
    {
      name: 'survey_preview_urls',
      description: 'Return preview and live share URLs for this project.',
      minPermission: 'ask',
      parameters: { type: 'object', properties: {} },
      async execute() {
        const scopedId = currentProjectId();
        if (!scopedId) throw new Error('projectId is required');
        const draft = await getDraft(env, accessToken, scopedId, request, ownerUserId);
        return { summary: 'Preview URLs ready', urls: draft.urls };
      },
    },
  ];

  // One setting of the study, changed by plain code: the page is not written again.
  if (assistantMode === 'spscheme' || assistantMode === 'agent') {
    tools.push({
      name: SET_COMPLETION_CODE_TOOL,
      // (The MCP server shares the description and has no recruitment tool, so the pointer is added here.)
      description: `${SET_COMPLETION_CODE_DESCRIPTION} For a study that recruits on Prolific, the Prolific completion code is set with ${RECRUITMENT_TOOL} instead: that sends participants back to Prolific with it.`,
      minPermission: 'edit_draft',
      executionMode: 'exclusive',
      parameters: SET_COMPLETION_CODE_PARAMETERS,
      async execute(args) {
        const scopedId = currentProjectId();
        if (!scopedId) throw new Error('projectId is required');
        try {
          return await setCompletionCode({ on: args?.on, code: args?.code }, {
            read: () => getDraft(env, accessToken, scopedId, request, ownerUserId),
            save: (body) => saveDraft(env, accessToken, scopedId, body, writerSource, ownerUserId),
          });
        } catch (error) {
          if (error?.code !== 'INVALID_COMPLETION_CODE') throw error;
          throw modeToolError({
            code: 'INVALID_TOOL_ARGUMENTS',
            path: 'code',
            message: error.message,
            retryAction: 'repair_args',
            repairHint: 'Ask the researcher for the code exactly as their panel gave it; do not make one up.',
          });
        }
      },
    });
  }
  // The study's own buttons, pressed for the researcher: Publish and the Settings window.
  if (assistantMode === 'spscheme' || assistantMode === 'agent') {
    tools.push({
      name: PUBLISH_TOOL,
      description: PUBLISH_DESCRIPTION,
      minPermission: 'edit_draft',
      domain: 'project',
      // Asked for in so many words: done at once. Otherwise the researcher confirms with a button.
      risk: typeof publishGate?.risk === 'function' ? publishGate.risk : 'publish',
      executionMode: 'exclusive',
      parameters: PUBLISH_PARAMETERS,
      async execute(args) {
        const scopedId = currentProjectId();
        if (!scopedId) throw new Error('projectId is required');
        return publishStudy(args, {
          changeFailed: publishGate?.changeFailed || null,
          read: async () => {
            const draft = await getDraft(env, accessToken, scopedId, request, ownerUserId);
            // The media library, for the one check the draft alone cannot make (a folder the page reads is missing).
            const row = await loadOwned(env, ownerUserId
              ? { serviceRole: true, userId: ownerUserId, projectId: scopedId }
              : { accessToken, projectId: scopedId }).catch(() => null);
            return {
              ...draft,
              library: Array.isArray(row?.preloaded_images) ? row.preloaded_images : null,
              mediaPrefix: row?.user_id && row?.id ? `${row.user_id}/${row.id}/` : null,
            };
          },
          publish: (body) => publishProject(env, accessToken, scopedId, { confirm: true, ...body }, ownerUserId),
        });
      },
    });
    tools.push({
      name: STUDY_SETTINGS_TOOL,
      description: STUDY_SETTINGS_DESCRIPTION,
      minPermission: 'edit_draft',
      domain: 'project',
      executionMode: 'exclusive',
      parameters: STUDY_SETTINGS_PARAMETERS,
      async execute(args) {
        const scopedId = currentProjectId();
        if (!scopedId) throw new Error('projectId is required');
        try {
          return await updateStudySettings(args, {
            read: () => getDraft(env, accessToken, scopedId, request, ownerUserId),
            saveProject: (fields) => updateProjectMeta(env, accessToken, scopedId, fields, ownerUserId),
            saveDraft: (body) => saveDraft(env, accessToken, scopedId, body, writerSource, ownerUserId),
          });
        } catch (error) {
          if (!['NO_SETTING_GIVEN', 'INVALID_STUDY_NAME', 'INVALID_STUDY_DESCRIPTION', 'INVALID_RESPONSE_LIMIT'].includes(error?.code)) throw error;
          throw modeToolError({
            code: 'INVALID_TOOL_ARGUMENTS',
            path: error.path || '',
            message: error.message,
            retryAction: 'repair_args',
            repairHint: 'Pass only what the researcher asked to change; ask them when the new name or the number is not given.',
          });
        }
      },
    });
  }
  // The "Recruitment and short link" window, filled in for the researcher.
  if (assistantMode === 'spscheme' || assistantMode === 'agent') {
    tools.push({
      name: RECRUITMENT_TOOL,
      description: RECRUITMENT_DESCRIPTION,
      minPermission: 'edit_draft',
      domain: 'project',
      executionMode: 'exclusive',
      parameters: RECRUITMENT_PARAMETERS,
      async execute(args) {
        const scopedId = currentProjectId();
        if (!scopedId) throw new Error('projectId is required');
        try {
          return await setRecruitment(args, {
            read: () => getDraft(env, accessToken, scopedId, request, ownerUserId),
            save: (body) => saveDraft(env, accessToken, scopedId, body, writerSource, ownerUserId),
          });
        } catch (error) {
          if (error?.code !== 'INVALID_RECRUITMENT') throw error;
          throw modeToolError({
            code: 'INVALID_TOOL_ARGUMENTS',
            path: error.path || '',
            message: error.message,
            retryAction: 'repair_args',
            repairHint: 'Pass only what the researcher gave, in the field it belongs to; ask them for a code, a link or a parameter name that is missing, and never make one up.',
          });
        }
      },
    });
    tools.push({
      name: SHORT_LINK_TOOL,
      description: SHORT_LINK_DESCRIPTION,
      minPermission: 'edit_draft',
      domain: 'project',
      executionMode: 'exclusive',
      parameters: SHORT_LINK_PARAMETERS,
      async execute(args) {
        const scopedId = currentProjectId();
        if (!scopedId) throw new Error('projectId is required');
        try {
          return await setShortLink(args, {
            read: () => getDraft(env, accessToken, scopedId, request, ownerUserId),
            saveSlug: (slug) => setProjectPublicSlug(env, accessToken, scopedId, slug, ownerUserId),
          });
        } catch (error) {
          if (error?.code !== 'INVALID_SHORT_LINK') throw error;
          throw modeToolError({
            code: 'INVALID_TOOL_ARGUMENTS',
            path: error.path || '',
            message: error.message,
            retryAction: 'repair_args',
            repairHint: 'Use lowercase English letters, digits and single hyphens, 2 to 40 characters.',
          });
        }
      },
    });
  }
  // The Image library tab's "New folder" and "Move", done for the researcher. No file is deleted.
  if (assistantMode === 'spscheme' || assistantMode === 'agent') {
    tools.push({
      name: MEDIA_ORGANIZE_TOOL,
      description: MEDIA_ORGANIZE_DESCRIPTION,
      minPermission: 'edit_draft',
      domain: 'media',
      executionMode: 'exclusive',
      parameters: MEDIA_ORGANIZE_PARAMETERS,
      async execute(args) {
        const scopedId = currentProjectId();
        if (!scopedId) throw new Error('projectId is required');
        const owner = { accessToken, userId: ownerUserId || null, serviceRole: Boolean(ownerUserId) };
        try {
          return await organizeMedia(args, {
            read: () => readMediaLibrary(env, owner, scopedId),
            save: (next) => saveMediaLibrary(env, owner, scopedId, next),
            linkFolder: async (folder) => {
              const draft = await getDraft(env, accessToken, scopedId, request, ownerUserId);
              const site = draft?.surveyConfig?.spSite;
              if (!site) return false;
              const linked = Array.isArray(site.mediaFolders) ? site.mediaFolders : [];
              if (linked.includes(folder)) return true;
              await saveDraft(env, accessToken, scopedId, {
                expectedDraftUpdatedAt: draft.draftUpdatedAt,
                surveyConfig: { ...draft.surveyConfig, spSite: { ...site, mediaFolders: [...linked, folder] } },
              }, writerSource, ownerUserId);
              return true;
            },
          });
        } catch (error) {
          if (error?.code !== 'INVALID_MEDIA_ORGANIZE') throw error;
          throw modeToolError({
            code: 'INVALID_TOOL_ARGUMENTS',
            path: error.path || '',
            message: error.message,
            retryAction: 'repair_args',
            repairHint: 'One thing per call. A move needs toFolder and one of files, fromFolder or nameContains. Ask the researcher when it is not clear which files they mean.',
          });
        }
      },
    });
  }
  // The Image library tab's "Delete", done for the researcher: they are shown the files and press Delete first.
  if (assistantMode === 'spscheme' || assistantMode === 'agent') {
    const library = () => {
      const scopedId = currentProjectId();
      if (!scopedId) throw new Error('projectId is required');
      const owner = { accessToken, userId: ownerUserId || null, serviceRole: Boolean(ownerUserId) };
      return {
        read: () => readMediaLibrary(env, owner, scopedId),
        save: (next) => saveMediaLibrary(env, owner, scopedId, next),
        keyOf: (raw) => mediaEntryKey(raw, env),
      };
    };
    tools.push({
      name: MEDIA_DELETE_TOOL,
      description: MEDIA_DELETE_DESCRIPTION,
      minPermission: 'edit_draft',
      domain: 'media',
      risk: 'delete',
      executionMode: 'exclusive',
      parameters: MEDIA_DELETE_PARAMETERS,
      approvalPreview: (args) => deletionPreview(args, library()),
      async execute(args, toolCtx) {
        const io = library();
        try {
          return await deleteMedia(args, {
            ...io,
            confirmed: toolCtx?.confirmed || null,
            deleteObjects: async (keys) => {
              const state = await io.read();
              if (!state.prefix) return;
              for (let i = 0; i < keys.length; i += 50) {
                // eslint-disable-next-line no-await-in-loop
                await deletePrefixMedia(env, state.prefix, keys.slice(i, i + 50));
              }
            },
          });
        } catch (error) {
          if (error?.code !== 'INVALID_MEDIA_DELETE') throw error;
          throw modeToolError({
            code: 'INVALID_TOOL_ARGUMENTS',
            path: error.path || '',
            message: error.message,
            retryAction: 'repair_args',
            repairHint: 'Say which files: files (names as the library lists them), fromFolder, or nameContains. Ask the researcher when it is not clear which files they mean.',
          });
        }
      },
    });
  }
  // The download of the study's responses: the tool counts them, the reply's button downloads them.
  if ((assistantMode === 'spscheme' || assistantMode === 'agent') && userId) {
    tools.push({
      name: DATA_DOWNLOAD_TOOL,
      description: DATA_DOWNLOAD_DESCRIPTION,
      minPermission: 'ask',
      domain: 'project',
      parameters: DATA_DOWNLOAD_PARAMETERS,
      async execute(args) {
        const scopedId = currentProjectId();
        if (!scopedId) throw new Error('projectId is required');
        const ctx = ownerUserId
          ? { userId, serviceRole: true }
          : { accessToken, userId };
        return studyDataDownload(env, ctx, scopedId, args);
      },
    });
  }
  // Where the participants are in the study's task (pages that save progress). Read only.
  if ((assistantMode === 'spscheme' || assistantMode === 'agent') && userId) {
    tools.push({
      name: TASK_PROGRESS_TOOL,
      description: TASK_PROGRESS_DESCRIPTION,
      minPermission: 'ask',
      domain: 'results',
      parameters: TASK_PROGRESS_PARAMETERS,
      async execute(args) {
        const scopedId = currentProjectId();
        if (!scopedId) throw new Error('projectId is required');
        const ctx = ownerUserId
          ? { userId, serviceRole: true }
          : { accessToken, userId };
        return studyTaskProgress(env, ctx, scopedId, args);
      },
    });
  }
  // A copy of the study as a new study of the same researcher. This study is not written to.
  if ((assistantMode === 'spscheme' || assistantMode === 'agent') && userId) {
    tools.push({
      name: COPY_STUDY_TOOL,
      description: COPY_STUDY_DESCRIPTION,
      minPermission: 'edit_draft',
      domain: 'project',
      executionMode: 'exclusive',
      parameters: COPY_STUDY_PARAMETERS,
      async execute(args) {
        const scopedId = currentProjectId();
        if (!scopedId) throw new Error('projectId is required');
        const ctx = ownerUserId
          ? { userId, serviceRole: true }
          : { accessToken, userId };
        try {
          return await copyOwnStudy(env, ctx, scopedId, args, { zh: !/^en/i.test(String(language || '')) });
        } catch (error) {
          if (error?.code !== 'INVALID_COPY_STUDY') throw error;
          throw modeToolError({
            code: 'INVALID_TOOL_ARGUMENTS',
            path: error.path || '',
            message: error.message,
            retryAction: 'repair_args',
            repairHint: 'name is the copy\'s name as text (leave it out when the researcher gave none); withImages is true or false.',
          });
        }
      },
    });
  }
  // "Version history → Restore", done for the researcher: they are shown the version and press the button first.
  if (assistantMode === 'spscheme' || assistantMode === 'agent') {
    const history = () => {
      const scopedId = currentProjectId();
      if (!scopedId) throw new Error('projectId is required');
      return {
        read: () => getDraft(env, accessToken, scopedId, request, ownerUserId),
        listVersions: () => listRestorableVersions(env, accessToken, scopedId, ownerUserId),
        scopedId,
      };
    };
    tools.push({
      name: RESTORE_VERSION_TOOL,
      description: RESTORE_VERSION_DESCRIPTION,
      minPermission: 'edit_draft',
      domain: 'project',
      // Always asked: it replaces the draft and what participants get.
      risk: 'publish',
      executionMode: 'exclusive',
      parameters: RESTORE_VERSION_PARAMETERS,
      approvalPreview: async (args) => {
        try {
          const { read, listVersions } = history();
          return await restorePreview(args, { read, listVersions });
        } catch (error) {
          // A version that is no number: nothing to confirm; the tool itself reports it.
          if (error?.code === 'INVALID_RESTORE_VERSION') return null;
          throw error;
        }
      },
      async execute(args, toolCtx) {
        const { read, listVersions, scopedId } = history();
        try {
          return await restoreVersion(args, {
            read,
            listVersions,
            confirmed: toolCtx?.confirmed || null,
            restore: ({ version, expectedDraftUpdatedAt }) => rollbackProject(env, accessToken, scopedId, { version, expectedDraftUpdatedAt }, ownerUserId),
            readAfter: read,
          });
        } catch (error) {
          if (error?.code !== 'INVALID_RESTORE_VERSION') throw error;
          throw modeToolError({
            code: 'INVALID_TOOL_ARGUMENTS',
            path: error.path || '',
            message: error.message,
            retryAction: 'repair_args',
            repairHint: 'Pass version as a number from the list (call the tool with no arguments to see it); ask the researcher which version when it is not clear.',
          });
        }
      },
    });
  }
  if (assistantMode === 'generate') {
    tools.splice(3, 0, {
      name: 'survey_submit_generated_draft',
      description: 'Save a complete generated survey. Provide expectedDraftUpdatedAt from survey_get_draft and surveyConfig with title and pages[{name, elements:[{type,name}]}]. The server wraps this as one replaceConfig.',
      minPermission: 'edit_draft',
      parameters: {
        type: 'object',
        additionalProperties: true,
        required: ['expectedDraftUpdatedAt', 'surveyConfig'],
        properties: {
          expectedDraftUpdatedAt: { type: 'string' },
          surveyConfig: submitSchema,
        },
      },
      async execute(args) {
        const scopedId = currentProjectId();
        if (!scopedId) throw new Error('projectId is required');
        const contractError = classifySubmitDraftError(args);
        if (contractError) throw modeToolError(contractError);
        return saveReplaceConfig({
          env,
          accessToken,
          scopedId,
          expectedDraftUpdatedAt: args.expectedDraftUpdatedAt,
          surveyConfig: args.surveyConfig,
          writerSource,
          ownerUserId,
          generateGoal,
        });
      },
    });
  } else {
    tools.splice(3, 0, {
      name: 'survey_apply_operations',
      description: applyContract.description,
      minPermission: 'edit_draft',
      parameters: applyContract.parameters,
      async execute(args) {
        const scopedId = currentProjectId();
        if (!scopedId) throw new Error('projectId is required');
        const operations = normalizeOperationsArg(args?.operations);
        if (!Array.isArray(operations)) {
          throw modeToolError({
            code: 'INVALID_TOOL_ARGUMENTS',
            path: 'operations',
            message: 'operations must be an array of {op, ...}. A single replaceConfig object is also accepted.',
            retryAction: 'repair_args',
            repairHint: 'Resend survey_apply_operations with operations:[{op:"replaceConfig",surveyConfig:{title,pages}}]. Do not send a prose JSON blob or an operations object.',
          });
        }
        const result = await applyProjectOperations(env, accessToken, scopedId, {
          expectedDraftUpdatedAt: args.expectedDraftUpdatedAt,
          operations,
          assistantMode,
        }, writerSource, ownerUserId);
        const stats = summarizeSurveyConfig(result.surveyConfig);
        // Saved, but built in a way that gives the researcher something else than they asked for
        // (copies of one question, or many images above one answer): said first, so it is not missed.
        return {
          summary: `Applied ${result.applied?.length || 0} operation(s) and saved`,
          ...fixBeforeReply(result.validation),
          draftUpdatedAt: result.draftUpdatedAt,
          applied: result.applied,
          inverse: result.inverse,
          validation: result.validation,
          surveyConfig: result.surveyConfig,
          pageCount: stats.pageCount,
          questionCount: stats.questionCount,
          types: stats.types,
        };
      },
    });
  }
  return tools;
}
