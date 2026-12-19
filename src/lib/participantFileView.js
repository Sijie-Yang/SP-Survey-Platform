/**
 * Photos and files participants sent, shown to the researcher: read through
 * GET /api/participant-files with the researcher's own sign-in (the database
 * decides who may read them), kept as blob URLs while the page is open.
 */
import { supabase } from './supabase';

const cache = new Map();

export function participantFileUrl(projectId, fileId) {
  const key = `${projectId}/${fileId}`;
  if (!cache.has(key)) {
    const pending = (async () => {
      const session = supabase ? (await supabase.auth.getSession())?.data?.session : null;
      const res = await fetch(`/api/participant-files?project=${encodeURIComponent(projectId)}&file=${encodeURIComponent(fileId)}`, {
        headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
      });
      if (!res.ok) throw new Error(res.status === 404 ? 'not found' : `HTTP ${res.status}`);
      return URL.createObjectURL(await res.blob());
    })();
    cache.set(key, pending);
    pending.catch(() => cache.delete(key));
  }
  return cache.get(key);
}

// ── Map: which web-map tiles cover a set of positions ───────────────────────

const TILE = 256;
const lngX = (lng, z) => ((lng + 180) / 360) * TILE * 2 ** z;
const latY = (lat, z) => {
  const r = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * TILE * 2 ** z;
};

/**
 * The view for a map block: { width, height, zoom, tiles: [{ url, left, top }], at(lat, lng) => [x, y] }
 * in pixels of a width × height picture. Picks the closest zoom that fits every position.
 */
export function mapView(positions, { width = 640, height = 380, pad = 28, maxZoom = 18 } = {}) {
  const list = (positions || []).filter((p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng));
  if (!list.length) return null;
  let zoom = maxZoom;
  for (; zoom > 1; zoom -= 1) {
    const xs = list.map((p) => lngX(p.lng, zoom));
    const ys = list.map((p) => latY(p.lat, zoom));
    if (Math.max(...xs) - Math.min(...xs) <= width - 2 * pad && Math.max(...ys) - Math.min(...ys) <= height - 2 * pad) break;
  }
  const xs = list.map((p) => lngX(p.lng, zoom));
  const ys = list.map((p) => latY(p.lat, zoom));
  const left = (Math.max(...xs) + Math.min(...xs)) / 2 - width / 2;
  const top = (Math.max(...ys) + Math.min(...ys)) / 2 - height / 2;
  const tiles = [];
  const n = 2 ** zoom;
  for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + width) / TILE); tx += 1) {
    for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + height) / TILE); ty += 1) {
      if (ty < 0 || ty >= n) continue;
      const wrapped = ((tx % n) + n) % n;
      tiles.push({ url: `https://tile.openstreetmap.org/${zoom}/${wrapped}/${ty}.png`, left: tx * TILE - left, top: ty * TILE - top });
    }
  }
  return { width, height, zoom, tiles, at: (lat, lng) => [lngX(lng, zoom) - left, latY(lat, zoom) - top] };
}
