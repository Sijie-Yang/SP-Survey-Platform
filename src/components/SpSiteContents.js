import React, { useState } from 'react';
import { Box, ButtonBase, IconButton, Typography } from '@mui/material';
import { Check, ExpandLess, ExpandMore } from '@mui/icons-material';

/**
 * The contents of an SP-Scheme page as a tree: screens, the rounds of a screen
 * that repeats, and the pages inside one round (steps). A press opens that
 * place in the preview. With `counts` every row also shows how many open
 * comments sit there (a screen's number includes its rounds and steps), so the
 * list of places and the list of comments read as one.
 *
 * Used twice: in the preview's 目录 menu, and as the top of Studio's side
 * column beside the survey.
 *
 * Why three levels (Peter, 2026-12-24): one round often holds several pages
 * (look, rate, say why); with rounds as the lowest level those pages could not
 * be opened or checked one by one.
 */
const RED = '#e5372b';

function Count({ n }) {
  if (!n) return null;
  return (
    <Box component="span" data-testid="sp-site-contents-count" sx={{ ml: 0.75, minWidth: 18, height: 18, px: 0.5, borderRadius: 9, bgcolor: RED, color: '#fff', fontSize: 11, fontWeight: 700, lineHeight: '18px', textAlign: 'center', flexShrink: 0 }}>
      {n > 99 ? '99+' : n}
    </Box>
  );
}

function Row({ level, on, label, note, count, fold, onOpen, testId }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', pl: 0.5 + level * 2, pr: 0.5, bgcolor: on ? 'action.selected' : 'transparent', '&:hover': { bgcolor: 'action.hover' } }}>
      <ButtonBase
        onClick={onOpen}
        data-testid={testId}
        aria-current={on ? 'true' : undefined}
        className={on ? 'Mui-selected' : undefined}
        sx={{ flex: 1, minWidth: 0, justifyContent: 'flex-start', textAlign: 'left', py: 0.6, px: 0.5, gap: 0.5, fontSize: 13.5, color: level && !on ? 'text.secondary' : 'text.primary', borderRadius: 1 }}
      >
        <Box component="span" sx={{ width: 18, display: 'inline-flex', color: 'primary.main', flexShrink: 0 }}>{on ? <Check sx={{ fontSize: 16 }} /> : null}</Box>
        <Box component="span" sx={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</Box>
        {note ? <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1, whiteSpace: 'nowrap', flexShrink: 0 }}>{note}</Typography> : null}
        <Count n={count} />
      </ButtonBase>
      {fold || <Box sx={{ width: 30, flexShrink: 0 }} />}
    </Box>
  );
}

export default function SpSiteContents({ screens = [], current = null, counts = null, onOpen, L, sx }) {
  // Folded or unfolded by hand; otherwise the place on show is unfolded.
  const [byHand, setByHand] = useState({});
  const say = L || ((en) => en);
  const countAt = (key) => (counts ? counts.get(key) || 0 : 0);
  const foldButton = (key, open, what) => (
    <IconButton
      size="small"
      aria-label={open ? say(`Hide the ${what[0]}`, `收起${what[1]}`) : say(`Show the ${what[0]}`, `展开${what[1]}`)}
      onClick={(event) => { event.stopPropagation(); setByHand((was) => ({ ...was, [key]: !open })); }}
      data-testid="sp-site-preview-contents-fold"
      sx={{ flexShrink: 0 }}
    >
      {open ? <ExpandLess fontSize="small" /> : <ExpandMore fontSize="small" />}
    </IconButton>
  );
  const stepRows = (item, round, level) => item.steps.map((title, s) => {
    const on = item.id === current?.screenId && (current?.round || 0) === round && (current?.step || 0) === s;
    return (
      <Row
        key={`${item.id}#${round}#${s}`}
        level={level}
        on={on}
        label={title ? `${s + 1}. ${title}` : say(`Step ${s + 1}`, `第 ${s + 1} 步`)}
        count={countAt(`${item.id}#${round}#${s}`)}
        onOpen={() => onOpen?.(item.id, round, s)}
        testId="sp-site-preview-contents-step"
      />
    );
  });
  return (
    <Box data-testid="sp-site-contents" sx={sx}>
      {screens.map((item, i) => {
        const rounds = Math.max(1, Number(item.rounds) || 1);
        const steps = Array.isArray(item.steps) && item.steps.length > 1 ? item.steps : [];
        const here = item.id === current?.screenId;
        const many = rounds > 1;
        const parts = many || steps.length > 0;
        const open = parts && (byHand[item.id] ?? here);
        const note = [many ? say(`${rounds} rounds`, `${rounds} 轮`) : '', steps.length ? say(many ? `${steps.length} steps each` : `${steps.length} steps`, many ? `每轮 ${steps.length} 步` : `${steps.length} 步`) : ''].filter(Boolean).join(' · ');
        const rows = [(
          <Row
            key={item.id}
            level={0}
            on={here}
            label={`${i + 1}. ${item.title}`}
            note={note}
            count={countAt(item.id)}
            fold={parts ? foldButton(item.id, open, many ? ['rounds', '轮次'] : ['steps', '步骤']) : null}
            onOpen={() => onOpen?.(item.id, null, null)}
            testId="sp-site-preview-contents-item"
          />
        )];
        if (open && many) {
          for (let r = 0; r < rounds; r += 1) {
            const onRound = here && (current?.round || 0) === r;
            const key = `${item.id}#${r}`;
            const stepsOpen = steps.length > 0 && (byHand[key] ?? onRound);
            rows.push(
              <Row
                key={key}
                level={1}
                on={onRound && !steps.length}
                label={say(`Round ${r + 1}`, `第 ${r + 1} 轮`)}
                count={countAt(key)}
                fold={steps.length ? foldButton(key, stepsOpen, ['steps', '步骤']) : null}
                onOpen={() => onOpen?.(item.id, r, null)}
                testId="sp-site-preview-contents-round"
              />,
            );
            if (stepsOpen) rows.push(...stepRows({ ...item, steps }, r, 2));
          }
        } else if (open) rows.push(...stepRows({ ...item, steps }, 0, 1));
        return rows;
      })}
    </Box>
  );
}
