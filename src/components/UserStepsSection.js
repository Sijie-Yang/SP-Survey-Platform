import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Tooltip,
  Typography,
} from '@mui/material';
import CheckIcon from '@mui/icons-material/Check';
import { ROAD, accountRow, getUserSteps, weekRows } from '../lib/userStepsView';

// 平台管理 → 平台增长 → 走到哪一步. Data: get_user_steps() in supabase/user_steps.sql.
// Chinese only, like the rest of 平台管理.

const cardSx = { borderRadius: 2, boxShadow: '0 2px 12px rgba(0,0,0,0.06)' };
const headSx = { whiteSpace: 'nowrap', fontWeight: 600 };
const SHOWN = 12;

function HeadCells() {
  return ROAD.map((step) => (
    <Tooltip key={step.key} title={step.hint}>
      <TableCell align="center" sx={headSx}>{step.label}</TableCell>
    </Tooltip>
  ));
}

function WeekTable({ rows }) {
  return (
    <Table size="small" data-testid="user-steps-weeks">
      <TableHead>
        <TableRow>
          <TableCell sx={headSx}>注册的那一周</TableCell>
          <TableCell align="center" sx={headSx}>注册</TableCell>
          <HeadCells />
        </TableRow>
      </TableHead>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.week}>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{row.label}</TableCell>
            <TableCell align="center" sx={{ fontWeight: 600 }}>{row.signups}</TableCell>
            {row.cells.map((cell) => (
              <TableCell
                key={cell.key}
                align="center"
                sx={{
                  whiteSpace: 'nowrap',
                  fontVariantNumeric: 'tabular-nums',
                  // The fuller the cell, the more of that week's sign-ups got there.
                  bgcolor: cell.unknown || !cell.value ? undefined : (theme) => `rgba(${theme.palette.mode === 'dark' ? '51,140,237' : '37,125,224'},${0.06 + 0.3 * cell.share})`,
                }}
              >
                {cell.unknown ? (
                  <Typography component="span" variant="body2" color="text.disabled">—</Typography>
                ) : (
                  <>
                    {cell.value}
                    {cell.value ? <Typography component="span" variant="caption" color="text.secondary"> {Math.round(cell.share * 100)}%</Typography> : null}
                  </>
                )}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function AccountTable({ rows }) {
  return (
    <Table size="small" data-testid="user-steps-accounts">
      <TableHead>
        <TableRow>
          <TableCell sx={headSx}>账号</TableCell>
          <TableCell sx={headSx}>注册</TableCell>
          <HeadCells />
          <TableCell sx={headSx}>最远走到</TableCell>
          <TableCell sx={headSx}>最近一次</TableCell>
        </TableRow>
      </TableHead>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={`${row.email}-${row.signedUp}`}>
            <TableCell sx={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{row.email}</TableCell>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{row.signedUp.slice(5)}</TableCell>
            {row.cells.map((cell) => (
              <TableCell key={cell.key} align="center">
                {cell.reached ? (
                  <Tooltip title={typeof cell.reached === 'string' ? `第一次：${cell.reached}` : ''}>
                    <CheckIcon fontSize="small" color="primary" aria-label="到过" />
                  </Tooltip>
                ) : cell.reached === null ? (
                  <Typography component="span" variant="body2" color="text.disabled">—</Typography>
                ) : null}
              </TableCell>
            ))}
            <TableCell sx={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{row.furthest}</TableCell>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{row.lastAt ? row.lastAt.slice(5) : ''}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export default function UserStepsSection() {
  const [state, setState] = useState({ loading: true, data: null, error: null, missing: false });
  const [all, setAll] = useState(false);

  const load = useCallback(() => {
    let cancelled = false;
    getUserSteps()
      .then((res) => { if (!cancelled) setState({ loading: false, missing: false, ...res }); })
      .catch((err) => { if (!cancelled) setState({ loading: false, data: null, error: String(err?.message || err), missing: false }); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => load(), [load]);

  const d = state.data;
  const weeks = d ? weekRows(d) : [];
  const accounts = d ? (d.accounts || []).map((account) => accountRow(account, d.since || null)) : [];
  const shown = all ? accounts : accounts.slice(0, SHOWN);

  return (
    <Box sx={{ mt: 4 }} data-testid="user-steps">
      <Box sx={{ mb: 1.5 }}>
        <Typography variant="subtitle1" fontWeight={700}>走到哪一步</Typography>
        <Typography variant="body2" color="text.secondary">
          每一周注册的人里，有多少人走到了每一步；看哪一步掉的人最多。不含管理员账号。
          {d ? (d.since ? `打开、上传、试填、看结果、导出从 ${d.since} 开始记录，更早的显示为“—”。` : '打开、上传、试填、看结果、导出还没有记录到，暂时显示为“—”。') : ''}
        </Typography>
      </Box>
      {state.loading ? (
        <Box sx={{ textAlign: 'center', py: 3 }}><CircularProgress size={24} /></Box>
      ) : !d ? (
        <Alert severity="info">
          {state.missing
            ? '这张表需要先在 Supabase 运行 supabase/user_steps.sql。运行之前，平台不会记录这些步骤，其他功能不受影响。'
            : `加载失败：${state.error || '未知错误'}`}
        </Alert>
      ) : (
        <>
          <Card sx={cardSx}>
            <CardContent sx={{ p: 2.5 }}>
              {weeks.length ? (
                <Box sx={{ overflowX: 'auto' }}><WeekTable rows={weeks} /></Box>
              ) : (
                <Typography variant="body2" color="text.secondary">近 12 周没有新注册。</Typography>
              )}
            </CardContent>
          </Card>
          <Card sx={{ ...cardSx, mt: 2 }}>
            <CardContent sx={{ p: 2.5 }}>
              <Typography variant="body2" fontWeight={600} sx={{ mb: 1 }}>最近注册的账号</Typography>
              {accounts.length ? (
                <>
                  <Box sx={{ overflowX: 'auto' }}><AccountTable rows={shown} /></Box>
                  {accounts.length > SHOWN ? (
                    <Button size="small" sx={{ mt: 1 }} onClick={() => setAll((value) => !value)}>
                      {all ? '收起' : `显示全部 ${accounts.length} 个`}
                    </Button>
                  ) : null}
                </>
              ) : (
                <Typography variant="body2" color="text.secondary">还没有账号。</Typography>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </Box>
  );
}
