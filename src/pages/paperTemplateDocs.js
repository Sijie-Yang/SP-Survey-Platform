import { PAPER_TEMPLATE_CITATIONS } from './paperTemplateCitations';

/**
 * The studies SP-Wiki introduces: one short list per scene, read in order of time.
 *
 * A study is on the list when it started something others followed, is widely
 * built on, or covers a period or a method nothing else on the list covers.
 * Every one has a template in the library. `why` is the one line that says so.
 * scene: the place the study is about (the scene tag of its template).
 */
export const DOC_SCENES = ['street', 'public_space', 'nature', 'building', 'indoor', 'window_view'];

/** The five stages of the research line; a study's stage follows from its year. */
export const DOC_ERAS = [
  { id: 'origins', until: 1989, en: '1876–1989 · Origins', zh: '1876–1989 · 源头' },
  { id: 'scales', until: 2012, en: '1990–2012 · Scales and expert ratings', zh: '1990–2012 · 量表与专家评估' },
  { id: 'crowds', until: 2018, en: '2013–2018 · Crowds and street view', zh: '2013–2018 · 众包与街景' },
  { id: 'branching', until: 2023, en: '2019–2023 · Scaling up and branching out', zh: '2019–2023 · 细分与规模化' },
  { id: 'people-ai', until: Infinity, en: '2024 to today · Differences between people, and AI', zh: '2024 至今 · 人群差异与 AI' },
];
export const eraOf = (year) => DOC_ERAS.find(era => Number(year) <= era.until);

const study = (id, scene, name, en, zh) => ({ id, scene, year: id.slice(0, 4), name, why: { en, zh } });

const STUDIES = [
  // Streets
  study('1972-appleyard-livable', 'street', 'Livable Streets',
    'Compared three San Francisco streets with light, moderate and heavy traffic, and showed that heavier traffic leaves residents with fewer neighbours they know and a smaller area they feel is theirs. Research on street liveability starts here.',
    '比较旧金山三条车流量不同的街道，发现车越多，居民认识的邻居越少、觉得属于自己的范围越小。街道宜居性研究从这里开始。'),
  study('2009-ewing-measuring', 'street', 'Urban Design Qualities via Video Assessment',
    'Turned loose design terms such as imageability, enclosure and human scale into qualities an expert panel can score from video clips.',
    '把可意象性、围合感、人的尺度这些含糊的设计用语，变成专家组看视频片段就能评分的品质。'),
  study('2013-salesses-collaborative', 'street', 'Place Pulse 1.0',
    'Showed two street views at a time and asked which looks safer. The first large online comparison of street views, and the recipe most later street studies follow.',
    '每次展示两张街景，问哪一张看起来更安全。这是第一个大规模在线街景比较研究，后来的街景研究大多沿用这个做法。'),
  study('2014-naik-streetscore', 'street', 'Streetscore',
    'Trained a computer on crowd answers to predict perceived safety for streets nobody had rated, so a whole city could be mapped.',
    '用众包回答训练计算机，预测没人评过的街道的安全感，整座城市由此可以画成地图。'),
  study('2016-dubey-place', 'street', 'Place Pulse 2.0',
    'Extended the comparison to 56 cities and six qualities. Most later perception models are trained on its answers.',
    '把比较扩展到 56 个城市、六种感知。后来的感知模型大多用它的数据训练。'),
  study('2019-yao-human', 'street', 'Human–Machine Scoring',
    'Lets a small number of local ratings and a model correct each other, so a city can be scored without relying on data from elsewhere.',
    '让少量本地评分和模型相互修正，一个城市不必依赖别处的数据也能得到评分。'),
  study('2021-ito-assessing', 'street', 'Bikeability Perception',
    'Applied street view perception to cycling: ratings of street views sit beside image measures in one bikeability index for Singapore and Tokyo.',
    '把街景感知用到骑行上：街景评分和图像指标一起，组成新加坡和东京的骑行友好度指数。'),
  study('2022-qiu-subjective', 'street', 'Street Design Qualities (Shanghai)',
    'Put what people say about a street beside what image measures show, and asked which explains housing prices better.',
    '把人对街道的主观评价和图像客观指标放在一起，比较哪一个更能解释房价。'),
  study('2025-quintana-specs', 'street', 'SPECS',
    'Asked people in several countries to judge the same street views, and showed that perception varies with demographics and personality.',
    '请多个国家的人评价同一批街景，说明感知会随人群特征和性格而变。'),
  study('2025-zhang-which', 'street', 'Street Safety: People and Large Language Models',
    'Asked multimodal large language models to judge street safety and compared them with a set of human answers.',
    '让多模态大模型判断街道安全感，并用一组人的回答来对照。'),
  study('2025-yang-thermal', 'street', 'Thermal Comfort in Sight',
    'Asked people to judge thermal comfort from street view images, which links what a street looks like to how hot it feels.',
    '请人看街景图片判断热舒适，把“街道看起来怎样”和“感觉有多热”联系起来。'),

  // Neighbourhoods and public spaces
  study('1960-lynch-city', 'public_space', 'The Image of the City',
    'Asked residents to draw their city from memory and talk about it. The idea of imageability and the five elements (paths, edges, districts, nodes, landmarks) come from this book.',
    '请居民凭记忆画出自己的城市并接受访谈。“可意象性”和路径、边界、区域、节点、地标五要素都出自这本书。'),
  study('1980-russell-affective', 'public_space', 'Affective Quality of Places',
    'Described how a place feels with two axes, pleasant and arousing. The scales are still used today.',
    '用“愉悦”和“唤醒”两条轴描述一个地方给人的感受，这套量表沿用至今。'),
  study('1990-nasar-evaluative', 'public_space', 'The Evaluative Image of the City',
    'Asked residents which areas of their city they like and dislike, and mapped the answers: Lynch\'s image of the city, with evaluation added.',
    '请居民指出城市里喜欢和不喜欢的区域，并把回答画成地图：在 Lynch 的城市意象上加入了评价。'),
  study('2003-saelens-neighborhood', 'public_space', 'Neighborhood Environment Walkability Scale (NEWS)',
    'The standard questionnaire for asking residents how walkable their neighbourhood is.',
    '询问居民“所在社区是否适合步行”的标准问卷。'),
  study('2016-middel-outdoor', 'public_space', 'Outdoor Thermal Comfort in Sun and Shade',
    'A field survey across the seasons in Tempe, Arizona: people answered on the spot, in sun and in shade. It stands for surveys done on site.',
    '在美国亚利桑那州 Tempe 跨季节做的现场调查：人们在阳光下和树荫下当场作答。它代表在现场完成的问卷。'),
  study('2021-mitchell-soundscape', 'public_space', 'Soundscape Survey on Site (ISO 12913)',
    'Surveyed how public spaces sound, on site and following ISO 12913. Sound joins pictures as something perception surveys measure.',
    '按 ISO 12913 在现场调查公共空间的声景。声音和图像一样，成为感知问卷测量的对象。'),
  study('2021-navarretehernandez-perceived', 'public_space', 'Perceived Safety and Design Interventions',
    'Edited design interventions into photographs of public spaces and assigned them at random, then compared how safe women and men felt.',
    '把设计改造做进公共空间的照片里，随机分配给参与者，再比较女性和男性的安全感。'),

  // Nature and landscape
  study('1976-daniel-scenic', 'nature', 'Scenic Beauty Estimation (SBE)',
    'Turned ratings of forest photographs into scenic beauty values that can be compared across raters. The method is still in use.',
    '把森林照片的评分换算成不同评分者之间可以比较的风景美学值，这个方法沿用至今。'),
  study('1995-kaplan-art', 'nature', 'Attention Restoration Theory (ART)',
    'Explained why natural settings restore attention. Later restoration scales and studies take their theory from this paper.',
    '解释了自然环境为什么能恢复注意力。后来的恢复性量表和研究，理论都来自这篇文章。'),
  study('2003-herzog-searching', 'nature', 'Searching for Legibility',
    'Tested legibility, one of the predictors in the Kaplans\' preference matrix, with ratings of field and forest settings.',
    '用田野和森林场景的评分，检验 Kaplan 偏好矩阵里的预测因素之一：可读性。'),
  study('2014-berman-natural', 'nature', 'Natural or Manmade?',
    'Had people arrange and rate park scenes by how natural they look, and showed that the judgement follows simple visual features of the image.',
    '请人给公园场景按“看起来有多自然”排列和打分，并说明这个判断和图像的基础视觉特征有关。'),
  study('2016-schirpke-alpine', 'nature', 'Alpine Landscape Liking',
    'Collected ratings of Alpine landscapes and modelled their aesthetic value across a region, as a cultural ecosystem service.',
    '收集阿尔卑斯山景观的评分，并把美学价值作为一种文化生态系统服务，在整个区域建模。'),
  study('2017-seresinhe-scenic', 'nature', 'Scenic-Or-Not',
    'Used crowd ratings of outdoor photographs across Great Britain to learn what makes a place scenic.',
    '用英国各地户外照片的众包评分，学习什么样的地方算风景好。'),
  study('2019-grassini-grassini', 'nature', 'Natural and Urban Scenes with Brain Recordings',
    'Recorded brain activity while people looked at natural and urban scenes and rated them: natural scenes ask less of attention.',
    '在人们观看自然和城市场景并打分时记录脑电：自然场景占用的注意力更少。'),
  study('2022-stobbe-birdsongs', 'nature', 'Birdsongs and Traffic Noise',
    'An online listening experiment: birdsong lowered anxiety and paranoia, traffic noise did not. Nature can be studied through sound alone.',
    '一项在线聆听实验：鸟鸣降低了焦虑和偏执感，交通噪声没有。只靠声音也能研究自然。'),

  // Building exteriors
  study('2017-liu-machine', 'building', 'Facade Quality and Street-Wall Continuity',
    'Used expert ratings to teach a model to judge building facades and the continuity of the street wall across Beijing.',
    '用专家评分训练模型，评价北京全城的建筑立面质量和街墙连续性。'),
  study('2018-grebenkina-building', 'building', 'Building Facade Aesthetic Ratings',
    'Related how much people like facades and other man-made images to a measurable property of the image, the variety of its edge orientations.',
    '把人们对建筑立面等人造图像的喜好，和图像的一个可测量属性（边缘方向的多样程度）联系起来。'),
  study('2020-lavdas-organized', 'building', 'Organized Complexity and Preference',
    'Showed that people prefer complexity that is organised over both plain and chaotic patterns.',
    '说明人们偏好有组织的复杂，而不是单调或杂乱。'),
  study('2022-xiang-coloured', 'building', 'Coloured Solar Facades',
    'Asked how people judge coloured photovoltaic facades on high-rise housing, so perception sits beside daylight and energy as a design criterion.',
    '询问人们怎样评价高层住宅上的彩色光伏立面，让感知和采光、发电一样成为设计标准。'),
  study('2024-liang-building', 'building', 'Building Exterior Perception',
    'Collected ratings of building exteriors from street view images and extended them to whole cities.',
    '用街景图像收集人们对建筑外观的评分，并推广到整座城市。'),

  // Interiors
  study('2014-von-furnishing', 'indoor', 'Furnishing and Perceived Room Size',
    'A controlled experiment on rooms: furnishing changes how large and how spacious the same room appears.',
    '一项针对房间的控制实验：家具布置会改变同一个房间看起来的大小和宽敞程度。'),
  study('2016-nejati-restorative', 'indoor', 'Restorative Hospital Staff Break Areas',
    'Used simulated images of hospital staff break areas to compare how restorative different kinds of access to nature are.',
    '用模拟图片比较医院员工休息区里，不同的接触自然的方式各有多大的恢复作用。'),
  study('2018-van-greenery', 'indoor', 'Greenery in University Spaces',
    'Showed students the same university spaces with different kinds of greenery, and asked which they prefer and where they would recover best.',
    '给学生看同一处校园空间配上不同绿化的版本，问他们更喜欢哪一个、在哪里更能恢复精力。'),
  study('2020-cho-retail', 'indoor', 'Retail Interior Colour',
    'Varied the colours of a shop interior and measured perceived luxury and willingness to stay, with eye tracking beside the ratings.',
    '改变店铺室内的颜色，测量奢华感和停留意愿，评分之外还记录了眼动。'),
  study('2021-tawil-curved', 'indoor', 'Living Rooms in Virtual Reality',
    'Showed living rooms in virtual reality and measured mood and well-being, comparing curved with angular interiors.',
    '在虚拟现实里展示客厅，比较曲线和直角的室内设计，测量情绪和身心状态。'),
  study('2025-xing-biophilic', 'indoor', 'Biophilic Interiors and Stress Recovery',
    'Put people under stress first, then showed interiors with different amounts of nature and measured recovery and inspiration.',
    '先让参与者处于压力之下，再展示含有不同程度自然元素的室内，测量恢复和灵感。'),

  // Window views
  study('2019-chung-oppressive', 'window_view', 'Oppressive Window Views (Hong Kong)',
    'Modelled how oppressive and how noisy people find the view from a flat among densely packed high-rise housing.',
    '针对高密度高层住宅，建模人们觉得窗外景观有多压抑、有多吵。'),
  study('2020-elsadek-window', 'window_view', 'Window View and Relaxation',
    'Measured the body\'s response while people looked from a high-rise window at green space or at the city.',
    '在人们从高层窗口看绿地或看城市时，测量身体的反应。'),
  study('2021-soga-a', 'window_view', 'A Room with a Green View',
    'A survey in Tokyo during the COVID-19 pandemic: people who could see greenery from their window reported better mental health.',
    '新冠疫情期间在东京做的问卷：从窗口能看到绿色的人，心理健康状况更好。'),
  study('2022-kim-window', 'window_view', 'Window View Satisfaction (Seemo)',
    'Split satisfaction with a window view into content, access and privacy, and built a tool that designers can use early on.',
    '把窗景满意度拆成内容、可及性和私密性，并做成设计早期就能用的工具。'),
  study('2023-kent-window', 'window_view', 'Window View Preferences',
    'Tested whether a small set of view criteria can predict which window view people prefer.',
    '检验一小组窗景评价标准，能不能预测人们更喜欢哪一个窗景。'),
  study('2026-peng-city', 'window_view', 'City Landscape in Sight',
    'Collected crowd ratings of window views from real-estate photographs and extended them to a whole city.',
    '用房产照片收集人们对窗景的众包评分，并推广到整座城市。'),
];

export const PAPER_TEMPLATE_DOCS = STUDIES.map(doc => ({ ...doc, ...PAPER_TEMPLATE_CITATIONS[doc.id] }));

/** A written guide that is no longer on the list. Its address still opens; nothing lists it. */
const UNLISTED_DOCS = [
  { id: '2014-quercia-aesthetic', scene: 'street', year: '2014', name: 'UrbanGems', unlisted: true },
].map(doc => ({ ...doc, ...PAPER_TEMPLATE_CITATIONS[doc.id] }));

/** Earlier pages without a written guide: their address now opens the template in the library. */
export const RETIRED_DOC_IDS = new Set([
  '2021-ramirez-measuring', '2021-kruse-places', '2023-kang-assessing', '2023-torkko-how',
  '2025-gu-effective', '2025-li-street', '2025-danish-citizen', '2026-quintana-greenery',
  '2026-lopes-street-gsv', '2026-kang-decoding', '2027-wang-hotel-hue',
]);

export const DEFAULT_DOC_ID = '2013-salesses-collaborative';

export function paperTemplateDoc(id) {
  return PAPER_TEMPLATE_DOCS.find((item) => item.id === id) || UNLISTED_DOCS.find((item) => item.id === id) || null;
}
