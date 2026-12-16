/**
 * The assistant's run status as the researcher reads it. The run reports plain
 * English lines ("Using survey_get_draft…", "Working on step 3…"); here they
 * become the interface language, and a tool's own name becomes what it does.
 */
import { reviewRoleLabel } from './reviewMode';

// What the assistant is doing, in the researcher's words: a tool's own name says nothing to them.
const TOOL_STATUS_KEYS = {
  sp_scheme_write_page: 'aiSidebarStatusToolWritePage',
  survey_get_draft: 'aiSidebarStatusToolReadDraft',
  survey_capabilities: 'aiSidebarStatusToolReadDraft',
  survey_get_media_dataset: 'aiSidebarStatusToolReadMedia',
  media_list: 'aiSidebarStatusToolReadMedia',
  survey_apply_operations: 'aiSidebarStatusToolEdit',
  survey_apply_main_page: 'aiSidebarStatusToolEdit',
  survey_submit_generated_draft: 'aiSidebarStatusToolEdit',
  survey_validate: 'aiSidebarStatusToolCheck',
  survey_preflight: 'aiSidebarStatusToolCheck',
};

export function localizeLoadingStatus(status, t = {}) {
  if (!status) return '';
  const using = String(status).match(/^Using (.+)[.…]$/);
  if (using) return t[TOOL_STATUS_KEYS[using[1]]] || (t.aiSidebarStatusUsingTool || 'Using {tool}…').replace('{tool}', using[1]);
  const reviewRevising = String(status).match(/^Review round (\d+): revising…$/);
  if (reviewRevising) return (t.aiReviewStatusRevising || status).replace('{round}', reviewRevising[1]);
  const reviewRole = String(status).match(/^Review round (\d+): ([a-z]+)…$/);
  if (reviewRole) {
    return (t.aiReviewStatusRound || status)
      .replace('{round}', reviewRole[1])
      .replace('{role}', reviewRoleLabel(reviewRole[2], t));
  }
  const step = String(status).match(/^Working on step (\d+)[.…]$/);
  if (step) return (t.aiSidebarStatusStep || 'Working on step {step}…').replace('{step}', step[1]);
  const map = {
    'Thinking…': t.aiSidebarStatusThinking,
    'Thinking...': t.aiSidebarStatusThinking,
    'Queued…': t.aiSidebarStatusQueued,
    'Continuing survey generation…': t.aiSidebarStatusRunning,
    'Looking up the current settings…': t.aiSidebarStatusLookup || status,
    'Preparing the edit…': t.aiSidebarStatusAdjust || status,
    'Designing the survey…': t.aiSidebarStatusGenerate || status,
    'Working on your request…': t.aiSidebarStatusAgent || status,
    'Current mode is read-only…': t.aiSidebarStatusReadOnly || status,
    'Waiting for your approval…': t.aiSidebarStatusApproval,
    'Retrying model request…': t.aiSidebarStatusRetrying,
    'Compacting context and continuing…': t.aiSidebarStatusCompacting,
    'Verifying saved draft…': t.aiSidebarStatusVerifying,
  };
  if (/^Repairing configuration/.test(status)) return status;
  return map[status] || status;
}
