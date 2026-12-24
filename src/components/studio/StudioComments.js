import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Badge, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Drawer, IconButton, Snackbar, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography } from '@mui/material';
import { AdsClick, AutoAwesome, ChatBubbleOutline, Close, ListAlt, ViewSidebarOutlined } from '@mui/icons-material';
import SpSiteContents from '../SpSiteContents';
import { useRegion } from '../../contexts/RegionContext';
import { pointedLabel } from '../../lib/spSitePick';
import { commentWhere } from '../../lib/sharedChat';
import { groupNotes, MAX_ROUND, noteCounts, noteNumbers, orderNotes, partLabel, takeRound, whereLabel } from '../../lib/studyNotes';
import { StudioPanelHeader, useL } from './studioUi';

function when(iso, language) {
  const t = Date.parse(iso || '');
  if (!Number.isFinite(t)) return '';
  try {
    return new Date(t).toLocaleString(/^en/i.test(String(language || '')) ? 'en-GB' : 'zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

const RED = '#E5372B';

/**
 * Comments on a study: their own place, apart from the AI chat. A button in the study header with
 * the number of open comments opens a side panel that stays open while the page is used. It lists
 * every comment under the screen it was made on (who, what, where); a comment about a thing on the
 * page has a number, which also stands on that thing in the preview. Each comment can be handed to
 * the AI or resolved, and one button hands all of them to the AI in one go; what became of each is
 * then shown from the platform's own check of the page's code.
 *
 * A new comment starts from the preview's "评论" button: the place clicked (or the words dragged
 * over) comes here as `picked`, and a small box asks for the words, or for the new wording when
 * the text is retyped in place (the platform replaces it itself, without the AI). A comment on the
 * whole screen or the whole study starts from the panel.
 *
 * The panel is also the page's contents: on top, the tree of screens, rounds and the pages inside a
 * round, each with the number of open comments made there; a press opens that place in the preview
 * and brings its comments into view. Places and comments are one column, as in a review tool: where
 * am I, what was said here, what is still open elsewhere.
 *
 * On a wide screen the panel is a column of its own beside the survey (`host`: the element Studio
 * keeps for it, so the survey is never covered); elsewhere it is a drawer over the page.
 *
 * `api` is filled by the study's assistant (the comments are kept with the study's conversation).
 */
const SIDE_KEY = 'studioSideColumn';
const sideChoice = () => { try { return window.localStorage.getItem(SIDE_KEY) || ''; } catch { return ''; } };

export default function StudioComments({ comments = [], api, picked = null, onPickedDone, onAskedAi, where = null, screens = [], busy = false, lastRound = null, onGoTo = null, onRetype = null, side = false, host = null, openAtStart = false, onOpenChange = null, openAsk = null, ownButton = true }) {
  const L = useL();
  const { language } = useRegion();
  // As a column beside the survey it opens by itself when there is room, unless it was closed by hand before.
  const [open, setOpenState] = useState(() => Boolean(side) && (sideChoice() === 'open' || (Boolean(openAtStart) && sideChoice() !== 'closed')));
  const setOpen = (next) => setOpenState((was) => {
    const now = typeof next === 'function' ? next(was) : next;
    if (side && now !== was) { try { window.localStorage.setItem(SIDE_KEY, now ? 'open' : 'closed'); } catch { /* private mode */ } }
    return now;
  });
  const openChanged = useRef(onOpenChange);
  openChanged.current = onOpenChange;
  useEffect(() => { openChanged.current?.(open); }, [open]);
  // The survey preview's own "Contents" and "Comment" buttons open and close this panel (`openAsk`:
  // { key, open: true | 'toggle' }): the buttons and the panel are one thing, not two.
  const askKey = openAsk?.key;
  useEffect(() => {
    if (!askKey) return;
    setOpen(openAsk.open === 'toggle' ? (was) => !was : true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askKey]);
  const groupEls = useRef({});
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // A comment without a place on the page: on the whole screen ('screen') or the whole study ('general').
  const [about, setAbout] = useState('');
  // The box for a picked place: a comment ('note') or the new wording ('retype').
  const [mode, setMode] = useState('note');
  const [notice, setNotice] = useState('');
  const canRetype = Boolean(picked?.text && onRetype);
  useEffect(() => { if (picked) { setText(''); setError(''); setMode('note'); setAbout(''); } }, [picked]);

  // One order for everything: the list, the numbers on the page, and the round handed to the AI.
  const ordered = useMemo(() => orderNotes(comments, screens), [comments, screens]);
  const numbers = useMemo(() => noteNumbers(ordered), [ordered]);
  const groups = useMemo(() => groupNotes(comments, screens, language), [comments, screens, language]);
  const round = useMemo(() => takeRound(ordered), [ordered]);
  const inRound = round.withTarget.length + round.rest.length;
  const counts = useMemo(() => noteCounts(comments), [comments]);
  // Open a place of the page in the preview. A round or step is named only for a screen that has them.
  const goWhere = (place) => {
    if (!onGoTo || !place?.screenId) return;
    const steps = Number(place.steps) > 1;
    const parts = Number(place.rounds) > 1 || steps;
    onGoTo({ screenId: place.screenId, round: parts ? Number(place.round) || 0 : null, step: steps ? Number(place.step) || 0 : null });
  };
  const openPlace = (screenId, roundAt, stepAt) => {
    onGoTo?.({ screenId, round: roundAt, step: stepAt });
    groupEls.current[`s:${screenId}`]?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  };

  const close = () => { if (saving) return; setAbout(''); if (picked) onPickedDone?.(); };
  const post = async (words, targets, options) => {
    const result = await Promise.resolve(api.current.add(words, targets, options)).catch((e) => ({ success: false, error: e?.message }));
    if (result?.success) return true;
    setError(L('The comment could not be saved. Try again.', '评论没存上，请再试一次。'));
    return false;
  };
  const whyNot = (reason) => ({
    many: L('these words stand in more than one place of the page', '这几个字在页面里不止一处'),
    notfound: L('the page\'s script puts these words together, so they are not in its code as shown', '这几个字是页面脚本拼出来的，代码里没有原样'),
    chars: L('the new words hold quotes, brackets or other signs', '新文字里有引号、尖括号等符号'),
    code: L('a single word like this may also be a name in the code', '单个英文词可能也是代码里的名字'),
  }[reason] || L('the platform cannot be sure the page would still work', '平台不能确定改完页面还正常'));
  const save = async () => {
    const words = text.trim();
    if (!words || !api?.current?.add || saving) return;
    setSaving(true);
    setError('');
    if (picked && mode === 'retype') {
      const made = await Promise.resolve(onRetype(picked.text, words)).catch(() => ({ changed: false, reason: 'failed' }));
      if (made?.changed) {
        setSaving(false);
        setNotice(L('Changed. The preview shows the new words.', '已改好，预览里已是新文字。'));
        onPickedDone?.();
        return;
      }
      // Not sure enough to change it itself: kept as a comment for the AI, with the exact old and new words.
      const asNote = L(`Change "${picked.text}" to "${words}"`, `把「${picked.text}」改成「${words}」`);
      const kept = await post(asNote, [picked], { kind: picked.quote ? 'words' : 'thing', where: picked.where || null });
      setSaving(false);
      if (!kept) return;
      setNotice(L(`Not changed directly: ${whyNot(made?.reason)}. Kept as a comment for the AI.`, `这处没有直接改：${whyNot(made?.reason)}。已存为评论，交给 AI 时一起改。`));
      onPickedDone?.();
      setOpen(true);
      return;
    }
    const ok = picked
      ? await post(words, [picked], { kind: picked.quote ? 'words' : 'thing', where: picked.where || null })
      : await post(words, [], { kind: about === 'general' ? 'general' : 'screen', where: about === 'general' ? null : where });
    setSaving(false);
    if (!ok) return;
    setAbout('');
    if (picked) onPickedDone?.();
    setOpen(true);
  };
  const handToAi = (comment) => {
    api?.current?.handToAi?.(comment);
    if (!side) setOpen(false);
    onAskedAi?.();
  };
  const handAll = () => {
    if (!inRound || busy) return;
    api?.current?.handAllToAi?.(ordered);
    onAskedAi?.();
  };
  const startAbout = (what) => { setText(''); setError(''); setMode('note'); setAbout(what); };

  const count = comments.length;
  const boxOpen = Boolean(picked) || Boolean(about);
  const resultWords = {
    changed: L('changed', '已改'),
    handed: L('handed to the AI', '已交给 AI'),
    unchanged: L('not changed, still open', '没改到，仍在列表'),
  };
  const panel = (
        <Box data-testid="studio-comments" sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
          <StudioPanelHeader
            icon={screens.length ? <ListAlt /> : <ChatBubbleOutline />}
            title={screens.length ? L(`Contents and comments (${count})`, `目录和评论（${count}）`) : L(`Comments (${count})`, `评论（${count}）`)}
          >
            <Tooltip title={L('Fold', '收起')}>
              <IconButton size="small" onClick={() => setOpen(false)} aria-label={L('Close', '关闭')} data-testid="studio-comments-close">
                {side ? <ViewSidebarOutlined fontSize="small" /> : <Close fontSize="small" />}
              </IconButton>
            </Tooltip>
          </StudioPanelHeader>
          {screens.length > 0 && (
            <SpSiteContents
              screens={screens}
              current={where}
              counts={counts}
              onOpen={openPlace}
              L={L}
              sx={{ py: 0.5, maxHeight: '38%', overflowY: 'auto', flexShrink: 0, borderBottom: '1px solid', borderColor: 'divider' }}
            />
          )}
          <Box sx={{ display: 'flex', gap: 1, px: 2, pt: 1.25, flexWrap: 'wrap' }}>
            <Button size="small" variant="outlined" color="inherit" onClick={() => startAbout('screen')} disabled={!where || !api?.current?.add} data-testid="studio-comment-screen">
              {L('On this screen', '本屏意见')}
            </Button>
            <Button size="small" variant="outlined" color="inherit" onClick={() => startAbout('general')} disabled={!api?.current?.add} data-testid="studio-comment-general">
              {L('On the whole study', '总体意见')}
            </Button>
          </Box>
          <Box sx={{ flex: 1, overflowY: 'auto', p: 2, display: 'flex', flexDirection: 'column', gap: 1.25 }}>
            {lastRound?.items?.length > 0 && (
              <Box data-testid="studio-comments-round" sx={{ p: 1.25, borderRadius: 2, bgcolor: 'action.hover' }}>
                <Typography variant="caption" sx={{ fontWeight: 700, display: 'block', mb: 0.5 }}>
                  {L('Last round handed to the AI (checked by the platform)', '上一轮交给 AI 的结果（平台核对）')}
                </Typography>
                {lastRound.items.map((item) => (
                  <Box key={item.id} sx={{ display: 'flex', alignItems: 'baseline', gap: 0.75, py: 0.25 }} data-testid="studio-comments-round-item">
                    <Chip size="small" color={item.result === 'changed' ? 'success' : item.result === 'unchanged' ? 'warning' : 'default'} label={resultWords[item.result] || item.result} sx={{ height: 20, fontSize: 11 }} />
                    <Typography variant="caption" sx={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.text}</Typography>
                  </Box>
                ))}
                {lastRound.left > 0 && (
                  <Typography variant="caption" color="text.secondary">{L(`${lastRound.left} more were not in that round.`, `还有 ${lastRound.left} 条没在那一轮里。`)}</Typography>
                )}
              </Box>
            )}
            {!count && (
              <Typography variant="body2" color="text.secondary" data-testid="studio-comments-empty">
                {L('No open comments. To leave one, press "Comment" above the survey preview and click a place on the page (or drag over words).', '还没有评论。要留评论，在问卷预览上方按"评论"，再点页面上的地方（或拖选几个字）。')}
              </Typography>
            )}
            {groups.map((group) => (
              <Box key={group.key} data-testid="studio-comments-group" ref={(el) => { groupEls.current[group.key] = el; }}>
                <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, display: 'block', mb: 0.5 }}>{group.title}</Typography>
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                  {group.notes.map((comment) => {
                    const n = numbers.get(comment.id);
                    const place = commentWhere(comment, pointedLabel, language);
                    const roundOf = partLabel(comment.where, screens.find((item) => item.id === comment.where?.screenId), language);
                    const canGo = Boolean(onGoTo && comment.where?.screenId);
                    return (
                      <Box key={comment.id} data-testid="studio-comment" sx={{ p: 1.25, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
                        <Box
                          onClick={canGo ? () => goWhere(comment.where) : undefined}
                          sx={{ cursor: canGo ? 'pointer' : 'default' }}
                          title={canGo ? L('Show this screen in the preview', '在预览里打开这一屏') : undefined}
                          data-testid="studio-comment-body"
                        >
                          <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1, mb: 0.25 }}>
                            {n ? (
                              <Box component="span" data-testid="studio-comment-number" sx={{ minWidth: 20, height: 20, px: 0.5, borderRadius: 10, bgcolor: RED, color: '#fff', fontSize: 12, fontWeight: 700, lineHeight: '20px', textAlign: 'center', alignSelf: 'center' }}>{n}</Box>
                            ) : null}
                            <Typography variant="body2" sx={{ fontWeight: 700 }}>{comment.author?.name || L('Someone', '有人')}</Typography>
                            <Typography variant="caption" color="text.secondary">{when(comment.createdAt, language)}</Typography>
                          </Box>
                          <Typography variant="body2" sx={{ wordBreak: 'break-word', whiteSpace: 'pre-wrap' }}>{comment.text}</Typography>
                          {(place || roundOf) ? (
                            <Typography variant="caption" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mt: 0.5 }}>
                              {place ? <AdsClick sx={{ fontSize: 12 }} /> : null}
                              {[roundOf, place].filter(Boolean).join(' · ')}
                            </Typography>
                          ) : null}
                        </Box>
                        <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
                          <Button size="small" variant="outlined" onClick={() => handToAi(comment)} disabled={!api?.current?.handToAi || busy} data-testid="studio-comment-ai">
                            {L('Ask AI to fix', '让 AI 改')}
                          </Button>
                          <Button size="small" color="inherit" onClick={() => api?.current?.resolve?.(comment.id)} data-testid="studio-comment-resolve">
                            {L('Resolve', '解决')}
                          </Button>
                        </Box>
                      </Box>
                    );
                  })}
                </Box>
              </Box>
            ))}
          </Box>
          {count > 0 && (
            <Box sx={{ p: 2, borderTop: '1px solid', borderColor: 'divider' }}>
              <Button fullWidth variant="contained" startIcon={<AutoAwesome />} onClick={handAll} disabled={busy || !inRound || !api?.current?.handAllToAi} data-testid="studio-comments-all">
                {L(`Hand all ${inRound} to the AI`, `全部交给 AI（${inRound} 条）`)}
              </Button>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75 }} data-testid="studio-comments-all-note">
                {busy
                  ? L('The AI is at work. Hand them over when it is done.', 'AI 正在工作，等它做完再交。')
                  : round.left > 0
                    ? L(`One round takes ${MAX_ROUND} comments about things on the page; ${round.left} wait for the next round.`, `一轮最多交 ${MAX_ROUND} 条指着页面的评论，另外 ${round.left} 条下一轮再交。`)
                    : L('One run for all of them. The platform then checks each one in the page\'s code: changed ones close, the others stay here.', '一次改完。改完后平台逐条核对代码：改到的自动关闭，没改到的留在这里。')}
              </Typography>
            </Box>
          )}
        </Box>
  );
  return (
    <>
      {ownButton && (
        <Tooltip title={screens.length ? L('Contents and comments', '目录和评论') : L('Comments', '评论')}>
          <IconButton onClick={() => setOpen((was) => !was)} aria-label={L('Comments', '评论')} data-testid="studio-comments-button">
            <Badge badgeContent={count} color="warning" max={99}>
              <ChatBubbleOutline />
            </Badge>
          </IconButton>
        </Tooltip>
      )}

      {/* Stays open beside the page: more places can be clicked while the list is in view. */}
      {side
        ? (open && host ? createPortal(panel, host) : null)
        : (
          <Drawer anchor="right" variant="persistent" open={open} PaperProps={{ sx: { width: { xs: '100%', sm: 380 }, boxShadow: 8 } }}>
            {panel}
          </Drawer>
        )}

      <Dialog open={boxOpen} onClose={close} fullWidth maxWidth="xs">
        <DialogTitle sx={{ pb: 1 }}>{L('Leave a comment', '留评论')}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mb: 1.5 }} data-testid="studio-comment-where">
            {picked ? <AdsClick sx={{ fontSize: 14 }} /> : null}
            {picked
              ? [pointedLabel(picked, language), picked.where ? whereLabel(picked.where, screens, language) : ''].filter(Boolean).join(' · ')
              : about === 'general'
                ? L('The whole study', '整个研究')
                : L(`The whole screen: ${whereLabel(where, screens, language)}`, `整屏：${whereLabel(where, screens, language)}`)}
          </Typography>
          {canRetype && (
            <ToggleButtonGroup exclusive size="small" value={mode} onChange={(event, next) => { if (!next) return; setMode(next); setText(next === 'retype' ? picked.text : ''); setError(''); }} sx={{ mb: 1.5 }}>
              <ToggleButton value="note" data-testid="studio-comment-mode-note">{L('Write a comment', '写意见')}</ToggleButton>
              <ToggleButton value="retype" data-testid="studio-comment-mode-retype">{L('Retype the text', '直接改字')}</ToggleButton>
            </ToggleButtonGroup>
          )}
          <TextField
            autoFocus
            fullWidth
            multiline
            minRows={mode === 'retype' ? 1 : 3}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={mode === 'retype' ? L('The new words', '新的文字') : L('What do you want to say about it?', '想说什么？')}
            inputProps={{ 'data-testid': 'studio-comment-text', maxLength: mode === 'retype' ? 300 : 2000 }}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save(); }}
          />
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
            {mode === 'retype'
              ? L('The platform replaces these words in the page itself, at once and without the AI, when they stand in the page exactly once. Otherwise it is kept as a comment for the AI.', '平台自己把页面上这几个字换掉，马上生效，不经过 AI。只有这几个字在页面里只出现一处时才直接换，否则存为评论交给 AI。')
              : L('Everyone on this study sees it. The AI does not, until someone hands it over.', '研究里的所有人都看得到。AI 看不到，除非有人交给它。')}
          </Typography>
          {error && <Typography variant="caption" color="error" sx={{ display: 'block', mt: 0.5 }}>{error}</Typography>}
        </DialogContent>
        <DialogActions>
          <Button onClick={close} disabled={saving}>{L('Cancel', '取消')}</Button>
          <Button variant="contained" onClick={save} disabled={!text.trim() || saving || (mode === 'retype' && text.trim() === String(picked?.text || '').trim())} data-testid="studio-comment-save">
            {mode === 'retype' ? L('Change it', '改掉') : L('Post', '发表')}
          </Button>
        </DialogActions>
      </Dialog>
      <Snackbar open={Boolean(notice)} autoHideDuration={7000} onClose={() => setNotice('')} message={notice} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }} ContentProps={{ 'data-testid': 'studio-comment-notice' }} />
    </>
  );
}
