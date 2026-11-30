import React, { useContext, useMemo } from 'react';
import { Box, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import { useRegion } from '../../contexts/RegionContext';
import { isChineseLanguage } from '../../lib/uiLanguages';
import { ImageResolverContext } from './imageResolverContext';
import { stimulusUnitLabels } from '../../lib/mediaIdentity';
import { perImageBreakdown, questionWords } from '../../lib/sameScreenMedia';
import { average, pct, stdDev } from '../../lib/stats';

const cellSx = { py: 0.75, px: 1, whiteSpace: 'nowrap' };

/**
 * Answers of a plain question (single choice, rating, yes/no) split by the image
 * shown with each answer. Renders nothing when no answer carries an image.
 */
export default function PerImageAnswers({ question, answers, surveyConfig = null }) {
  const { language } = useRegion();
  const zh = isChineseLanguage(language);
  const resolved = useContext(ImageResolverContext);
  const table = useMemo(() => perImageBreakdown(question, answers), [question, answers]);
  const labels = useMemo(() => stimulusUnitLabels((table?.images || []).map((row) => row.key)), [table]);
  if (!table) return null;
  const rows = [...table.images].sort((a, b) => String(labels.get(a.key)).localeCompare(String(labels.get(b.key)), undefined, { numeric: true }));
  const src = (url) => (resolved?.get?.(url) || (typeof url === 'string' && /^(https?:\/\/|\/)/.test(url) ? url : null));
  const host = table.from ? questionWords(surveyConfig, table.from) : '';
  const note = host
    ? (zh
      ? `这道题和「${host}」在同一屏，每个回答算在同一位参与者同一轮看到的那张图片上。`
      : `Answered on the same screen as “${host}”: each answer counts for the image shown in the same round.`)
    : '';
  return <Box sx={{ mt: 2.5 }} data-testid="per-image-answers">
    <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>{zh ? '按图片分' : 'By image'}</Typography>
    {note && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>{note}</Typography>}
    <TableContainer sx={{ maxWidth: '100%' }}>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell sx={cellSx}>{zh ? '图片' : 'Image'}</TableCell>
            <TableCell sx={cellSx} align="right">n</TableCell>
            {table.kind === 'choice' && table.options.map((option) => <TableCell key={option.value} sx={cellSx} align="right">{option.label}</TableCell>)}
            {table.kind === 'scalar' && <>
              <TableCell sx={cellSx} align="right">{zh ? '平均' : 'Mean'}</TableCell>
              <TableCell sx={cellSx} align="right">{zh ? '标准差' : 'SD'}</TableCell>
            </>}
            {table.kind === 'boolean' && <TableCell sx={cellSx} align="right">{zh ? '选“是”' : 'Yes'}</TableCell>}
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((row) => {
            const top = table.kind === 'choice' ? Math.max(0, ...table.options.map((o) => row.counts[o.value] || 0)) : 0;
            const sd = table.kind === 'scalar' ? stdDev(row.values) : null;
            return <TableRow key={row.key}>
              <TableCell sx={cellSx}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  {src(row.url)
                    ? <Box component="img" src={src(row.url)} alt="" loading="lazy" sx={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 1, flex: 'none' }} />
                    : <Box sx={{ width: 40, height: 40, bgcolor: 'grey.100', borderRadius: 1, flex: 'none' }} />}
                  <Typography variant="body2" noWrap sx={{ maxWidth: 220 }}>{labels.get(row.key)}</Typography>
                </Box>
              </TableCell>
              <TableCell sx={cellSx} align="right">{row.n}</TableCell>
              {table.kind === 'choice' && table.options.map((option) => {
                const count = row.counts[option.value] || 0;
                return <TableCell key={option.value} sx={{ ...cellSx, fontWeight: count && count === top ? 700 : 400, color: count ? 'text.primary' : 'text.disabled' }} align="right">
                  {pct(count, row.n)}% <Typography component="span" variant="caption" color="text.secondary">({count})</Typography>
                </TableCell>;
              })}
              {table.kind === 'scalar' && <>
                <TableCell sx={cellSx} align="right">{average(row.values)?.toFixed(2) ?? '–'}</TableCell>
                <TableCell sx={cellSx} align="right">{sd == null ? '–' : sd.toFixed(2)}</TableCell>
              </>}
              {table.kind === 'boolean' && <TableCell sx={cellSx} align="right">
                {pct(row.yes, row.n)}% <Typography component="span" variant="caption" color="text.secondary">({row.yes})</Typography>
              </TableCell>}
            </TableRow>;
          })}
        </TableBody>
      </Table>
    </TableContainer>
  </Box>;
}
