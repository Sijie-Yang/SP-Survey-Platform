import React, { useMemo } from 'react';
import { Box, Button, Typography } from '@mui/material';
import { AutoAwesome, CheckCircle } from '@mui/icons-material';
import { imageDrawPlan, imageUseSignature } from '../../lib/imageDrawPlan';
import { StudioCard, useL } from './studioUi';

const MAX_PLAN_LINES = 6;

/** One sentence per image question: how its images are chosen (from imageDrawPlan, no model). */
export function drawPlanSentences(plan, L) {
  const lines = [];
  (plan?.questions || []).forEach((q) => {
    const name = L(`"${q.title}"`, `「${q.title}」`);
    const from = q.folders.length
      ? L(`the folder ${q.folders.join(', ')}`, `${q.folders.join('、')} 文件夹`)
      : L('the image library', '图片库');
    if (q.how === 'manual') {
      lines.push(L(`${name}: shows the images you picked by hand.`, `${name}：显示你手动选定的图片。`));
    } else if (q.how === 'set') {
      lines.push(q.rounds > 1
        ? L(`${name}: each round shows one whole set of ${q.perRound} from ${from}, ${q.rounds} rounds.`, `${name}：每轮显示${from}里的一整组（${q.perRound} 张），共 ${q.rounds} 轮。`)
        : L(`${name}: shows one whole set of ${q.perRound} from ${from}.`, `${name}：显示${from}里的一整组（${q.perRound} 张）。`));
    } else if (q.how === 'category') {
      lines.push(q.rounds > 1
        ? L(`${name}: each round draws ${q.perRound} by category from ${from}, ${q.rounds} rounds.`, `${name}：每轮按类别从${from}抽 ${q.perRound} 张，共 ${q.rounds} 轮。`)
        : L(`${name}: draws ${q.perRound} by category from ${from}.`, `${name}：按类别从${from}抽 ${q.perRound} 张。`));
    } else {
      const base = q.rounds > 1
        ? L(`${name}: each round draws ${q.perRound} at random from ${from}, ${q.rounds} rounds.`, `${name}：每轮从${from}随机抽 ${q.perRound} 张，共 ${q.rounds} 轮。`)
        : L(`${name}: draws ${q.perRound} at random from ${from}.`, `${name}：从${from}随机抽 ${q.perRound} 张。`);
      const unrelated = q.perRound > 1
        ? L(` The ${q.perRound} images of a round are put together at random, not a fixed pair or set.`, `同一轮的 ${q.perRound} 张是随机凑在一起的，不是固定的一对（一组）。`)
        : '';
      lines.push(base + unrelated);
    }
  });
  (plan?.page?.folders || []).forEach(({ folder, count }) => {
    lines.push(L(
      `The page reads the folder ${folder} (${count} files) itself and decides how to pick, pair and order them.`,
      `页面自己读取 ${folder} 文件夹（${count} 个文件），怎么抽取、配对和排序由页面决定。`,
    ));
  });
  if (plan?.page?.dynamic && !plan.page.folders.length) {
    lines.push(L(
      'The page reads the image folders itself and decides how to pick, pair and order them.',
      '页面自己读取图片文件夹，怎么抽取、配对和排序由页面决定。',
    ));
  }
  return lines;
}

/**
 * "How images are drawn": what a participant gets, in plain words, for the
 * researcher to confirm. The text is the note the AI wrote with the page
 * (`spSite.imageNote`, checked against the page when the built-in AI writes
 * it); a survey without one shows the sentences the platform reads from the
 * survey itself. "Confirm" stores the confirmation with a fingerprint of the
 * page and its draw, so a later change asks again; "Change it" puts a
 * message in the AI assistant's box for the researcher to finish.
 * Shows nothing for a survey without images.
 * @param {(patch: object) => void} onSaveConfig saves fields of the survey config
 * @param {((text: string) => void)|null} onDraftAi fills the assistant's message box (absent without an assistant)
 */
export default function StudioImageUseCard({ project, config, busy = false, onSaveConfig, onDraftAi = null }) {
  const L = useL();
  const mediaPrefix = project?.userId ? `${project.userId}/${project.id}/` : null;
  const plan = useMemo(() => imageDrawPlan(config, project?.preloadedImages || [], mediaPrefix), [config, project, mediaPrefix]);
  const note = String(config?.spSite?.imageNote || '').trim();
  const sentences = useMemo(() => drawPlanSentences(plan, L), [plan, L]);
  const signature = useMemo(() => imageUseSignature(plan, { note, siteId: config?.spSite?.id }), [plan, note, config]);
  if (!plan.usesImages) return null;

  const confirmed = config?.imageUseConfirmed?.signature === signature;
  const shown = sentences.slice(0, MAX_PLAN_LINES);
  const text = note || sentences.join(' ');
  const confirm = () => onSaveConfig({ imageUseConfirmed: { signature, at: new Date().toISOString() } });
  const change = () => onDraftAi(L(
    `How images are drawn now: ${text}\nPlease change it to: `,
    `现在的抽图方式是：${text}\n请改成：`,
  ));

  return (
    <StudioCard title={L('How images are drawn', '抽图说明')} data-testid="studio-image-use">
      {note ? (
        <Typography variant="body2" sx={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere', maxHeight: 220, overflowY: 'auto' }} data-testid="studio-image-note">{note}</Typography>
      ) : (
        <Box data-testid="studio-image-plan">
          {shown.map((line) => (
            <Typography key={line} variant="body2" sx={{ overflowWrap: 'anywhere', mb: 0.25 }}>{line}</Typography>
          ))}
          {sentences.length > shown.length && (
            <Typography variant="body2" color="text.secondary">
              {L(`${sentences.length - shown.length} more image questions work the same way.`, `还有 ${sentences.length - shown.length} 道图片题，用法类似。`)}
            </Typography>
          )}
        </Box>
      )}
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75 }}>
        {note
          ? L('Written by the AI that made the page.', '由写这个页面的 AI 说明。')
          : L('Read from the survey by the platform.', '由平台从问卷里读出。')}
      </Typography>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mt: 1.25 }}>
        {confirmed ? (
          <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, color: 'success.main' }} data-testid="studio-image-use-confirmed">
            <CheckCircle fontSize="small" />
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{L('Confirmed', '已确认')}</Typography>
          </Box>
        ) : (
          <Button size="small" variant="contained" onClick={confirm} disabled={busy} data-testid="studio-image-use-confirm">
            {L('Confirm', '确认')}
          </Button>
        )}
        {onDraftAi && (
          <Button size="small" variant={confirmed ? 'text' : 'outlined'} startIcon={<AutoAwesome />} onClick={change} disabled={busy} data-testid="studio-image-use-change">
            {L('Change it', '需要修改')}
          </Button>
        )}
      </Box>
    </StudioCard>
  );
}
