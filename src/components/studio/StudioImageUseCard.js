import React, { useMemo } from 'react';
import { Box, Button, Chip, Typography } from '@mui/material';
import { AutoAwesome, CheckCircle } from '@mui/icons-material';
import { imageDrawPlan, imageUseSignature } from '../../lib/imageDrawPlan';
import { mediaLibraryFiles } from '../../lib/spSchemeMediaBrief';
import { StudioCard, useL } from './studioUi';

const MAX_PLAN_LINES = 8;
const FILE_NAME_RE = /[\p{L}\p{N}_.-]+\.(?:jpe?g|png|webp|gif|avif|bmp|svg|mp4|webm|mov|mp3|wav|ogg|m4a)\b/giu;

/**
 * File names the note mentions that the media library does not hold, while the
 * library has files: the note was written before the upload (or names example
 * files). Empty when the library is empty (then example names are expected).
 */
export function noteNamesMissing(note, pool = [], prefix = null) {
  const files = mediaLibraryFiles(pool, prefix);
  if (!files.length || !note) return [];
  const have = new Set(files.map((f) => String(f.name).toLowerCase()));
  const named = [...new Set(String(note).match(FILE_NAME_RE) || [])];
  return named.filter((name) => !have.has(name.toLowerCase()));
}
const MAX_NAMED_SHOWN = 6;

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
  const named = plan?.page?.named || [];
  if (named.length) {
    const list = (files) => files.slice(0, MAX_NAMED_SHOWN).map((file) => file.name).join(L(', ', '、')) + (files.length > MAX_NAMED_SHOWN ? L(', …', ' 等') : '');
    const missing = named.filter((file) => !file.inLibrary);
    lines.push(L(
      `Fixed images: the page always shows ${named.length === 1 ? 'this file' : `these ${named.length} files`}: ${list(named)}.`,
      `固定图片：页面固定显示这 ${named.length} 个文件：${list(named)}。`,
    ) + (missing.length ? L(
      ` ${missing.length === named.length ? (named.length === 1 ? 'It is not' : 'None of them is') : `${missing.length} of them ${missing.length === 1 ? 'is' : 'are'} not`} in the image library yet${missing.length === named.length ? '' : ` (${list(missing)})`}, so nothing shows for ${missing.length === 1 ? 'it' : 'them'} until uploaded.`,
      `其中 ${missing.length} 个图片库里还没有${missing.length === named.length ? '' : `（${list(missing)}）`}，上传之前显示不出来。`,
    ) : ''));
  }
  if (plan?.page?.dynamic && !plan.page.folders.length) {
    lines.push(L(
      'The page reads the image folders itself and decides how to pick, pair and order them.',
      '页面自己读取图片文件夹，怎么抽取、配对和排序由页面决定。',
    ));
  }
  return lines;
}

/**
 * One row per place the survey takes images from (from imageDrawPlan, no model):
 * every question the platform draws for, every folder the page reads itself,
 * and the files the page fixes by name.
 * @returns {{ key, title, tag, tone: 'random'|'fixed'|'page', detail, warn }[]}
 */
export function drawPlanRows(plan, L) {
  const rows = [];
  const sep = L(' · ', ' · ');
  (plan?.questions || []).forEach((q) => {
    const from = q.folders.length
      ? L(`from the folder ${q.folders.join(', ')}`, `来自 ${q.folders.join('、')} 文件夹`)
      : L('from the whole image library', '来自整个图片库');
    const rounds = q.rounds > 1
      ? L(`${q.perRound} per round, ${q.rounds} rounds`, `每轮 ${q.perRound} 张，共 ${q.rounds} 轮`)
      : L(`${q.perRound} image${q.perRound === 1 ? '' : 's'}`, `${q.perRound} 张`);
    const base = { key: `q:${q.name}`, title: q.title };
    if (q.how === 'manual') {
      rows.push({ ...base, tag: L('Fixed', '固定'), tone: 'fixed', detail: L('Always the images you picked by hand in the editor.', '始终显示你在编辑器里手动选定的图片。'), warn: '' });
      return;
    }
    if (q.how === 'set') {
      rows.push({ ...base, tag: L('Whole set', '整组'), tone: 'random', detail: [L(`one whole set of ${q.perRound} each time`, `每次显示一整组（${q.perRound} 张）`), q.rounds > 1 ? L(`${q.rounds} rounds`, `共 ${q.rounds} 轮`) : '', from].filter(Boolean).join(sep), warn: '' });
      return;
    }
    if (q.how === 'category') {
      rows.push({ ...base, tag: L('By category', '按类别'), tone: 'random', detail: [rounds, L('drawn by category', '按类别抽取'), from].join(sep), warn: '' });
      return;
    }
    const need = q.noRepeat ? q.need : q.perRound;
    rows.push({
      ...base,
      tag: L('Random', '随机'),
      tone: 'random',
      detail: [
        rounds,
        from,
        q.rounds > 1 ? (q.noRepeat ? L('no image twice for one participant', '同一位参与者不重复') : L('an image may come again', '同一张可能再次出现')) : '',
        q.perRound > 1 ? L(`the ${q.perRound} images of a round are put together at random, not a fixed pair or set`, `同一轮的 ${q.perRound} 张是随机凑在一起的，不是固定的一对（一组）`) : '',
      ].filter(Boolean).join(sep),
      warn: need > q.available
        ? L(`Needs ${need} different images, ${q.available} there now.`, `需要 ${need} 张不同的图，现在有 ${q.available} 张。`)
        : '',
    });
  });
  (plan?.page?.folders || []).forEach(({ folder, count }) => {
    rows.push({
      key: `f:${folder}`,
      title: L(`Folder ${folder}`, `${folder} 文件夹`),
      tag: L('Page picks', '页面取图'),
      tone: 'page',
      detail: L(
        `${count} file${count === 1 ? '' : 's'} now. The page reads this folder itself; how it picks, pairs and orders them is in the description above.`,
        `现有 ${count} 个文件。页面自己读取这个文件夹，怎么抽取、配对和排序见上面的总体说明。`,
      ),
      warn: '',
    });
  });
  if (plan?.page?.dynamic && !(plan.page.folders || []).length) {
    rows.push({
      key: 'f:*',
      title: L('Image folders', '图片文件夹'),
      tag: L('Page picks', '页面取图'),
      tone: 'page',
      detail: L('The page reads the folders itself; how it picks, pairs and orders the files is in the description above.', '页面自己读取文件夹，怎么抽取、配对和排序见上面的总体说明。'),
      warn: '',
    });
  }
  const named = plan?.page?.named || [];
  if (named.length) {
    const list = (files) => files.slice(0, MAX_NAMED_SHOWN).map((file) => file.name).join(L(', ', '、')) + (files.length > MAX_NAMED_SHOWN ? L(', …', ' 等') : '');
    const missing = named.filter((file) => !file.inLibrary);
    rows.push({
      key: 'named',
      title: L('Files written into the page', '页面里写定的文件'),
      tag: L('Fixed', '固定'),
      tone: 'fixed',
      detail: L(`Always ${named.length === 1 ? 'this file' : `these ${named.length} files`}: ${list(named)}.`, `始终是这 ${named.length} 个文件：${list(named)}。`),
      warn: missing.length
        ? L(
          `Not in the image library yet: ${list(missing)}. ${missing.length === 1 ? 'It shows' : 'They show'} only after uploading under exactly ${missing.length === 1 ? 'this name' : 'these names'}.`,
          `图片库里还没有：${list(missing)}。按这个文件名上传之后才显示得出来。`,
        )
        : '',
    });
  }
  return rows;
}

const TAG_COLORS = { random: 'primary', fixed: 'warning', page: 'default' };

/**
 * "How images are drawn": what a participant gets, in plain words, for the
 * researcher to confirm. The text is the note the AI wrote with the page
 * (`spSite.imageNote`, checked against the page when the built-in AI writes
 * it) as the overall description, and under it one row per place images are
 * taken from, read from the survey by the platform: each question drawn at
 * random (how many, how many rounds, from where, repeats) or fixed, each
 * folder the page reads itself, and the files written into the page (with the
 * ones the library does not hold). "Confirm" stores the confirmation with a fingerprint of the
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
  const rows = useMemo(() => drawPlanRows(plan, L), [plan, L]);
  if (!plan.usesImages) return null;

  const confirmed = config?.imageUseConfirmed?.signature === signature;
  const shownRows = rows.slice(0, MAX_PLAN_LINES);
  const text = note || sentences.join(' ');
  const staleNames = useMemo(() => noteNamesMissing(note, project?.preloadedImages || [], mediaPrefix), [note, project, mediaPrefix]);
  const confirm = () => onSaveConfig({ imageUseConfirmed: { signature, at: new Date().toISOString() } });
  const change = () => onDraftAi(L(
    `How images are drawn now: ${text}\nPlease change it to: `,
    `现在的抽图方式是：${text}\n请改成：`,
  ));

  return (
    <StudioCard title={L('How images are drawn', '抽图说明')} data-testid="studio-image-use">
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontWeight: 600, mb: 0.5 }}>
        {L('Overall', '总体说明')}
      </Typography>
      {note ? (
        <>
          <Typography variant="body2" sx={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere', maxHeight: 220, overflowY: 'auto' }} data-testid="studio-image-note">{note}</Typography>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
            {L('Written by the AI that made the page.', '由写这个页面的 AI 说明。')}
          </Typography>
          {staleNames.length > 0 && (
            <Typography variant="body2" color="warning.dark" sx={{ mt: 0.5, overflowWrap: 'anywhere' }} data-testid="studio-image-note-stale">
              {L(
                `This note names files your media library does not hold (${staleNames.slice(0, 4).join(', ')}${staleNames.length > 4 ? ', …' : ''}). It was probably written before your upload. Press "Change it" to have it updated.`,
                `这段说明提到的文件不在你的媒体库里（${staleNames.slice(0, 4).join('、')}${staleNames.length > 4 ? ' 等' : ''}），可能是在你上传之前写的。点“需要修改”让 AI 更新。`,
              )}
            </Typography>
          )}
        </>
      ) : (
        <Typography variant="body2" color="text.secondary" data-testid="studio-image-no-note">
          {L('No description was written for this survey. The rows below are read from the survey by the platform.', '这份问卷没有写总体说明。下面每一行由平台从问卷里读出。')}
        </Typography>
      )}
      {rows.length > 0 && (
        <Box data-testid="studio-image-plan" sx={{ mt: 1.5 }}>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontWeight: 600, mb: 0.5 }}>
            {note
              ? L('Each place images are taken from (read from the page by the platform)', '每一处取图（平台从页面里读出，供你核对）')
              : L('Each place images are taken from', '每一处取图')}
          </Typography>
          <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '10px', overflow: 'hidden' }}>
            {shownRows.map((row, index) => (
              <Box
                key={row.key}
                data-testid="studio-image-row"
                sx={{ px: 1.25, py: 1, borderTop: index ? '1px solid' : 'none', borderColor: 'divider' }}
              >
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <Chip size="small" label={row.tag} color={TAG_COLORS[row.tone]} variant={row.tone === 'page' ? 'outlined' : 'filled'} sx={{ flexShrink: 0, fontWeight: 600 }} />
                  <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{row.title}</Typography>
                </Box>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25, overflowWrap: 'anywhere' }}>{row.detail}</Typography>
                {row.warn && (
                  <Typography variant="body2" color="warning.dark" sx={{ mt: 0.25, overflowWrap: 'anywhere' }} data-testid="studio-image-row-warn">{row.warn}</Typography>
                )}
              </Box>
            ))}
          </Box>
          {rows.length > shownRows.length && (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              {L(`${rows.length - shownRows.length} more image questions work the same way.`, `还有 ${rows.length - shownRows.length} 道图片题，用法类似。`)}
            </Typography>
          )}
        </Box>
      )}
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
