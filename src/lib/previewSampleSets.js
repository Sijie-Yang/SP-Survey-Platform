/**
 * Themed sample sets of the platform preview library: folders such as
 * "night" or "window" next to the general street samples at the root. While a
 * study has no media of its own, each folder an SP-Scheme page reads is
 * filled from the set its words point to (folder "night_streets", example
 * names "night01.jpg", or a page titled 夜间街景…), so a night-time study is
 * previewed with night pictures. A folder no set fits gets the general samples.
 */

/** Words (English and Chinese) that point to each set; a set's own folder name always counts too. */
export const SAMPLE_SET_WORDS = {
  // Only themed sounds and videos are kept under street: street pictures are the general samples at the root.
  street: ['street', 'streets', 'urban', 'city', 'traffic', 'road', '街', '街道', '街景', '城市', '交通', '道路'],
  night: ['night', 'nighttime', 'nightscape', 'evening', 'dark', 'lighting', '夜', '夜间', '夜景', '夜晚', '晚上', '照明'],
  window: ['window', 'windows', '窗', '窗景', '窗外'],
  park: ['park', 'parks', 'garden', 'gardens', 'greenspace', 'playground', '公园', '绿地', '花园', '游园'],
  nature: ['nature', 'natural', 'forest', 'woods', 'landscape', 'mountain', 'wilderness', '自然', '森林', '风景', '山', '荒野'],
  water: ['water', 'waterfront', 'river', 'lake', 'sea', 'coast', 'canal', 'bluespace', '水', '滨水', '河', '湖', '海', '水景'],
  plaza: ['plaza', 'square', 'squares', 'publicspace', '广场'],
  residential: ['residential', 'neighborhood', 'neighbourhood', 'community', 'housing', '住宅', '社区', '小区', '居住'],
  commercial: ['commercial', 'shop', 'shops', 'shopfront', 'storefront', 'retail', 'market', '商业', '商店', '店铺', '商铺'],
  interior: ['interior', 'indoor', 'indoors', 'room', 'rooms', 'office', 'classroom', '室内', '房间', '办公', '教室'],
  facade: ['facade', 'facades', 'building', 'buildings', 'architecture', '建筑', '立面'],
  rural: ['rural', 'village', 'countryside', 'farm', '乡村', '农村', '村'],
};

const tokens = (text) => String(text || '').toLowerCase().replace(/\.[a-z0-9]{2,4}$/, '').match(/[a-z]+|[一-鿿]+/g) || [];

/** Sets present in the pool: folder → items (root items are the general samples, under ''). */
export function sampleSets(pool = []) {
  const sets = {};
  (Array.isArray(pool) ? pool : []).forEach((item) => {
    const folder = String(item?.folder || '').replace(/^\/+|\/+$/g, '').split('/')[0].toLowerCase();
    (sets[folder] = sets[folder] || []).push(item);
  });
  return sets;
}

function setWords(name) {
  return [name, ...(SAMPLE_SET_WORDS[name] || [])].map((w) => w.toLowerCase());
}

/** How strongly `text` points to set `name`: whole-word hits for Latin words, substring hits for Chinese. */
function score(text, name) {
  const words = setWords(name);
  const list = tokens(text);
  let hits = 0;
  words.forEach((word) => {
    if (/[一-鿿]/.test(word)) {
      if (list.some((t) => /[一-鿿]/.test(t) && t.includes(word))) hits += 1;
    } else if (list.includes(word)) hits += 1;
  });
  return hits;
}

/** The page's own words about what it shows: its title and headings, without scripts or attributes. */
export function pageTopicText(html = '') {
  const text = String(html || '');
  const title = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(text) || [])[1] || '';
  const heads = [...text.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi)].map((m) => m[1]).join(' ');
  const survey = (/"title"\s*:\s*"([^"]{1,200})"/.exec(text) || [])[1] || '';
  return `${title} ${heads} ${survey}`.replace(/<[^>]+>/g, ' ');
}

/**
 * The themed set for one folder of a page: the folder's own words first, then
 * its example names, then the page's title; '' (the general samples) when no
 * set in `available` fits.
 */
export function sampleSetFor({ folder = '', examples = [], html = '', available = [] } = {}) {
  const names = available.filter(Boolean);
  if (!names.length) return '';
  const best = (text) => {
    let pick = '';
    let top = 0;
    names.forEach((name) => {
      const s = score(text, name);
      if (s > top) { top = s; pick = name; }
    });
    return pick;
  };
  return best(String(folder || '').replace(/[/_-]+/g, ' '))
    || best(examples.join(' ').replace(/[_-]+/g, ' '))
    || best(pageTopicText(html));
}
