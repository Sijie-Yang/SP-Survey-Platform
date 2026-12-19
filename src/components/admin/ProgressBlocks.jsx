/**
 * Two kinds of result blocks for tasks over several steps: a street map with
 * routes and places, and the photos participants sent. Both are drawn by the
 * platform from what the analysis code returned (see normalizeAnalysisResult).
 */
import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { Box, Dialog, Link, Typography } from '@mui/material';
import { BrokenImage } from '@mui/icons-material';
import { mapView, participantFileUrl } from '../../lib/participantFileView';

/** The study whose participant files the blocks below may show. */
export const ParticipantFilesContext = createContext('');

const LINE_COLORS = ['#1f6feb', '#d1242f', '#1a7f37', '#9a6700', '#8250df', '#bf3989', '#0a7d8c', '#57606a'];

export function MapBlockView({ block, zh, head }) {
  const view = useMemo(() => mapView([...block.lines.flatMap((l) => l.points), ...block.points]), [block]);
  if (!view) return null;
  const pct = (v, of) => `${(v / of) * 100}%`;
  return <Box sx={{ mb: 3 }} data-testid="ai-analysis-map">
    {head}
    <Box sx={{ position: 'relative', width: '100%', maxWidth: view.width, aspectRatio: `${view.width} / ${view.height}`, overflow: 'hidden', borderRadius: 1, border: '1px solid', borderColor: 'divider', bgcolor: '#eef1f4' }}>
      {view.tiles.map((t) => <img key={t.url + t.left} src={t.url} alt="" draggable={false} referrerPolicy="strict-origin-when-cross-origin" onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }}
        style={{ position: 'absolute', left: pct(t.left, view.width), top: pct(t.top, view.height), width: pct(256, view.width), height: pct(256, view.height) }} />)}
      <svg viewBox={`0 0 ${view.width} ${view.height}`} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>
        {block.lines.map((line, i) => {
          const pts = line.points.map((p) => view.at(p.lat, p.lng));
          const color = LINE_COLORS[i % LINE_COLORS.length];
          return <g key={i}>
            <polyline points={pts.map((p) => p.join(',')).join(' ')} fill="none" stroke={color} strokeWidth={3.5} strokeLinejoin="round" strokeLinecap="round" opacity={0.85} />
            <circle cx={pts[0][0]} cy={pts[0][1]} r={4.5} fill="#fff" stroke={color} strokeWidth={2.5} />
            <circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r={4.5} fill={color} />
          </g>;
        })}
        {block.points.map((p, i) => { const [x, y] = view.at(p.lat, p.lng); return <circle key={i} cx={x} cy={y} r={5} fill="#d1242f" stroke="#fff" strokeWidth={1.5}><title>{p.label}</title></circle>; })}
      </svg>
      <Typography variant="caption" sx={{ position: 'absolute', right: 4, bottom: 2, px: 0.5, bgcolor: 'rgba(255,255,255,0.8)', fontSize: 10 }}>
        © <Link href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</Link>
      </Typography>
    </Box>
    {block.lines.length > 0 && <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, mt: 1 }}>
      {block.lines.slice(0, 40).map((line, i) => <Typography key={i} variant="caption" sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
        <Box component="span" sx={{ width: 14, height: 4, borderRadius: 2, bgcolor: LINE_COLORS[i % LINE_COLORS.length] }} />
        {line.label || (zh ? `路线 ${i + 1}` : `Route ${i + 1}`)} · {line.points.length} {zh ? '个位置' : 'positions'}
      </Typography>)}
    </Box>}
  </Box>;
}

export function ParticipantFileThumb({ projectId, fileId, label, size = 140, onOpen }) {
  const [state, setState] = useState({ url: '', error: '' });
  useEffect(() => {
    let live = true;
    participantFileUrl(projectId, fileId).then((url) => { if (live) setState({ url, error: '' }); }).catch((err) => { if (live) setState({ url: '', error: err.message }); });
    return () => { live = false; };
  }, [projectId, fileId]);
  return <Box sx={{ width: size }} data-testid="participant-file">
    <Box onClick={() => state.url && onOpen?.(state.url)} sx={{ width: size, height: size, borderRadius: 1, overflow: 'hidden', bgcolor: 'action.hover', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: state.url ? 'zoom-in' : 'default' }}>
      {state.url ? <img src={state.url} alt={label || ''} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        : state.error ? <BrokenImage color="disabled" titleAccess={state.error} /> : null}
    </Box>
    {label && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', overflowWrap: 'anywhere', lineHeight: 1.3, mt: 0.25 }}>{label}</Typography>}
  </Box>;
}

export function PhotoRow({ projectId, items, size }) {
  const [open, setOpen] = useState('');
  return <>
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.25 }}>
      {items.map((item) => <ParticipantFileThumb key={item.file} projectId={projectId} fileId={item.file} label={item.label} size={size} onOpen={setOpen} />)}
    </Box>
    <Dialog open={Boolean(open)} onClose={() => setOpen('')} maxWidth="lg">
      {open && <img src={open} alt="" style={{ maxWidth: '90vw', maxHeight: '85vh', display: 'block' }} />}
    </Dialog>
  </>;
}

export function GalleryBlockView({ block, zh, head }) {
  const projectId = useContext(ParticipantFilesContext);
  return <Box sx={{ mb: 3 }} data-testid="ai-analysis-gallery">
    {head}
    {projectId
      ? <PhotoRow projectId={projectId} items={block.items} />
      : <Typography variant="body2" color="text.secondary">{zh ? `${block.items.length} 张照片（在结果页里显示）` : `${block.items.length} photos (shown on the Results page)`}</Typography>}
  </Box>;
}
