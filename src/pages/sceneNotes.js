/**
 * The six scene pages of the research line (/docs/scene-<scene>).
 *
 * Each scene has a lead (what researchers ask about this kind of place), one
 * paragraph per stage that says how its studies follow from each other, and a
 * closing note on what to keep in mind when planning a study of this scene.
 * The studies themselves come from paperTemplateDocs.js; nothing here names a
 * study that is not on that list.
 */
const p = (en, zh) => ({ en, zh });

export const SCENE_NOTES = {
  street: {
    lead: p(
      'A street is the place people pass through every day, so the questions are everyday ones: does it look safe, lively, pleasant to walk or cycle along? Street research is also where online picture surveys grew largest, because street view images cover whole cities and anyone can judge them from a screen.',
      '街道是人每天都要经过的地方，所以问题也很日常：看起来安不安全、有没有活力、适不适合走路和骑车。街景图片覆盖整座城市，任何人隔着屏幕都能判断，所以在线图片问卷也是在街道研究里做到最大规模的。'),
    eras: {
      origins: p(
        'The line starts on the street itself. Appleyard and Lintell talked to residents of three San Francisco streets and showed that traffic changes how people live on a street, not only how it looks.',
        '这条线从街道现场开始。Appleyard 和 Lintell 访谈旧金山三条街道的居民，说明车流改变的不只是街道的样子，还有人在街上的生活。'),
      scales: p(
        'Designers already had words for a good street, such as enclosure and human scale, but no agreed way to measure them. Ewing and Handy had an expert panel score video clips and wrote the terms down as qualities that can be rated.',
        '设计师早就有形容好街道的词，比如围合感、人的尺度，但没有公认的测量办法。Ewing 和 Handy 请专家组给视频片段打分，把这些词写成了可以评分的品质。'),
      crowds: p(
        'Street view images and online crowds changed the scale. Place Pulse asked one simple question about two pictures at a time, Streetscore taught a computer to answer it for streets nobody had rated, and Place Pulse 2.0 took the same recipe to 56 cities and six qualities. Most street studies since then use some part of this recipe.',
        '街景图片和网上的众包参与者改变了研究的规模。Place Pulse 每次只对两张图问一个简单的问题，Streetscore 让计算机替没人评过的街道作答，Place Pulse 2.0 又把同一套做法带到 56 个城市、六种感知。此后的街景研究大多沿用其中的一部分。'),
      branching: p(
        'With the recipe in place, studies moved to narrower questions and to their own cities: a few local ratings correcting a model, cycling instead of walking, and what people say about a street set beside what image measures show.',
        '做法定型之后，研究转向更具体的问题和各自的城市：用少量本地评分修正模型，把对象从步行换成骑行，把人对街道的评价和图像指标放在一起比较。'),
      'people-ai': p(
        'The newest studies ask who is answering. SPECS shows that the same street views are judged differently by different people, one study sets large language models beside human answers, and another asks people to judge something a picture cannot show directly: how hot the street feels.',
        '最新的研究开始问“是谁在回答”。SPECS 说明同一批街景在不同的人眼里并不一样，有研究把大模型的判断和人的回答放在一起对照，还有研究请人判断图片无法直接呈现的东西：这条街有多热。'),
    },
    takeaway: p(
      'When you plan a street study, decide first whether you need a score for every image (pairwise comparison over many images) or a careful answer about a few streets (rating scales with more questions per image). The two lead to different templates.',
      '设计街道研究时，先想清楚要的是每张图都有分数（大量图片两两比较），还是对少数街道的细致回答（每张图多问几道量表题）。两种需要对应不同的模板。'),
  },
  public_space: {
    lead: p(
      'Squares, parks, neighbourhoods and whole city districts are places people stay in, not only pass through. Research here asks what people remember of a place, how it makes them feel, and whether they feel comfortable and safe enough to use it. Much of it is done on site or with residents, because the answer depends on being there.',
      '广场、公园、社区和整片城区，是人会停留而不只是经过的地方。这里的研究问的是人记住了一个地方的什么、它让人有什么感受、人是否觉得舒适和安全到愿意使用。很多研究在现场做或找居民做，因为答案取决于人是否身在其中。'),
    eras: {
      origins: p(
        'Two starting points are still in use. Lynch asked residents to draw their city from memory and gave research the idea of imageability. Russell and Pratt described how a place feels with two axes, pleasure and arousal, which later scales keep returning to.',
        '有两个起点沿用至今。Lynch 请居民凭记忆画出自己的城市，提出了“可意象性”。Russell 和 Pratt 用愉悦和唤醒两条轴描述一个地方给人的感受，后来的量表反复回到这两条轴上。'),
      scales: p(
        'The next step added judgement and standard wording. Nasar asked residents which areas they like and dislike and drew the answers as a map. NEWS turned “is this neighbourhood good for walking” into a questionnaire that can be repeated anywhere.',
        '下一步加入了评价和标准化的题目。Nasar 请居民指出喜欢和不喜欢的区域，把回答画成地图。NEWS 把“这个社区适不适合步行”做成了在哪里都能重复使用的问卷。'),
      crowds: p(
        'While street research went online, part of public space research stayed outdoors. Middel and colleagues asked people about thermal comfort where they stood, in sun and in shade, across the seasons.',
        '街道研究转到线上的同时，一部分公共空间研究留在了户外。Middel 等人跨越几个季节，在人们站着的地方，分阳光下和树荫下询问热舒适。'),
      branching: p(
        'Recent studies widen what is measured and tighten how. Soundscape surveys measure what people hear on site under an international standard. Navarrete-Hernandez and colleagues edit design changes into photographs and assign them at random, which makes a perception survey work as an experiment.',
        '近年的研究一边拓宽测量的对象，一边收紧测量的方法。声景调查按国际标准在现场测量人听到了什么。Navarrete-Hernandez 等人把设计改造做进照片再随机分配，让感知问卷成为一项实验。'),
    },
    takeaway: p(
      'Ask first whether your question can be answered from a picture. Memory, sound, heat and use of a place usually need residents or an on-site survey; the effect of a design change can be tested online with edited pictures.',
      '先问自己的问题能不能看图回答。记忆、声音、冷热和对场所的使用，通常需要找居民或到现场问；设计改造的效果，可以用改过的图片在线上检验。'),
  },
  nature: {
    lead: p(
      'Research on natural scenes asks two questions that run side by side. One is about beauty: which landscapes do people prefer? The other is about restoration: does looking at, or listening to, nature help people recover? Both rely on showing many scenes to many people, which is why this line produced some of the earliest picture rating methods.',
      '自然场景的研究有两个并行的问题。一个关于美：人更喜欢什么样的景观？一个关于恢复：看自然、听自然，能不能帮人恢复？两者都要把很多场景给很多人看，所以最早的一批图片评分方法就出自这条线。'),
    eras: {
      origins: p(
        'Daniel and Boster had people rate photographs of forest and then converted the ratings into a scenic beauty value that can be compared between raters. Rating pictures on a scale, and correcting for how each person uses the scale, starts here.',
        'Daniel 和 Boster 请人给森林照片打分，再把评分换算成不同评分者之间可以比较的风景美学值。给图片打量表分、并修正每个人用量表的习惯，是从这里开始的。'),
      scales: p(
        'Theory came next. Kaplan explained why natural surroundings restore attention, and Herzog and Leverich tested one of the predictors in the Kaplans’ preference framework, legibility, with ratings of field and forest scenes. The restoration scales used today trace back to this work.',
        '接着出现的是理论。Kaplan 解释了自然环境为什么能恢复注意力，Herzog 和 Leverich 用田野和森林场景的评分，检验了 Kaplan 偏好框架里的预测因素之一：可读性。今天使用的恢复性量表，源头都在这里。'),
      crowds: p(
        'Larger image sets and online raters made it possible to ask what in the picture drives the answer. Berman and colleagues tied “how natural does it look” to basic visual features, Schirpke and colleagues mapped the beauty of Alpine landscapes across a region, and Scenic-Or-Not collected crowd ratings of outdoor photographs across Great Britain.',
        '更大的图片集和线上评分者，让研究可以追问“图片里的什么东西决定了回答”。Berman 等人把“看起来有多自然”和基础视觉特征联系起来，Schirpke 等人把阿尔卑斯山景观的美画成了区域地图，Scenic-Or-Not 收集了英国各地户外照片的众包评分。'),
      branching: p(
        'Recent studies add other measures and other senses: brain recordings while people view and rate scenes, and an online listening experiment that studies nature through sound alone.',
        '近年的研究加入了别的测量方式和别的感官：在人们看图打分时记录脑电，以及只靠声音研究自然的在线聆听实验。'),
    },
    takeaway: p(
      'Be clear which of the two questions you are asking. Preference needs many scenes and one or two quick ratings each; restoration needs fewer scenes, a longer look at each, and a restoration scale or a before-and-after measure.',
      '先弄清自己问的是哪一个问题。偏好研究需要很多场景，每个场景快速打一两个分；恢复研究的场景少一些、每个看得久一些，并配上恢复性量表或前后测。'),
  },
  building: {
    lead: p(
      'Here the object is the building itself, mostly its facade: is it pleasing, well kept, coherent with the street? Compared with street research this line is young, and its studies sit between architecture, which wants design guidance, and computer vision, which can now score every facade in a city.',
      '这里研究的对象是建筑本身，主要是立面：好不好看、维护得好不好、和街道协不协调。和街道研究相比，这条线还很年轻，它的研究夹在两头之间：建筑学想要设计依据，计算机视觉已经能给全城每一面立面打分。'),
    eras: {
      crowds: p(
        'Two approaches appear almost together. Liu and colleagues trained a model on expert ratings to judge facade quality and street-wall continuity across Beijing. Grebenkina and colleagues worked in the laboratory tradition and linked how much people like a facade to a measurable property of the image.',
        '两种做法几乎同时出现。Liu 等人用专家评分训练模型，评价北京全城的立面质量和街墙连续性。Grebenkina 等人延续实验室的传统，把人对立面的喜好和图像的一个可测量属性联系起来。'),
      branching: p(
        'The questions then became design questions. Lavdas and Schirpke showed that people prefer organised complexity to monotony or disorder, and Xiang and Matusiak asked how people judge coloured solar facades, so that perception stands beside daylight and energy yield as a design criterion.',
        '问题随后变成了设计问题。Lavdas 和 Schirpke 说明人偏好有组织的复杂，而不是单调或杂乱；Xiang 和 Matusiak 询问人们怎样评价彩色光伏立面，让感知和采光、发电一样成为设计标准。'),
      'people-ai': p(
        'Liang and colleagues brought the street view recipe to buildings: ratings of building exteriors collected on street view images and then extended to a whole city.',
        'Liang 等人把街景研究的做法用到建筑上：在街景图像上收集建筑外观的评分，再推广到整座城市。'),
    },
    takeaway: p(
      'Decide how much of the surroundings participants should see. A cropped facade isolates the design; a street view image shows the building as people meet it, with trees, cars and neighbours that also shape the answer.',
      '先决定让参与者看到多少周边环境。裁出来的立面能把设计单独拿出来看；街景图片呈现的是人实际遇到的建筑，树、车和相邻的房子也会影响回答。'),
  },
  indoor: {
    lead: p(
      'Indoor research asks how a room affects the people in it: does it feel spacious, calm, restorative, worth staying in? Rooms are easy to control, so most studies here are experiments. The same room is shown in several versions that differ in one thing, such as furniture, greenery, colour or the shape of the walls.',
      '室内研究问的是房间怎样影响身在其中的人：是否显得宽敞、让人平静、能恢复精力、愿意多待。房间容易控制，所以这里的研究大多是实验：同一个房间做出几个版本，只在一处不同，比如家具、绿化、颜色或墙面的形状。'),
    eras: {
      crowds: p(
        'The studies of these years set the pattern of changing one thing. Von Castell and colleagues showed that furnishing changes how large the same room looks. Nejati and colleagues compared ways of bringing nature into hospital staff break areas, and van den Bogerd and colleagues showed students the same campus space with different greenery.',
        '这几年的研究确立了“只改一处”的做法。Von Castell 等人说明家具布置会改变同一个房间看起来的大小。Nejati 等人比较了医院员工休息区里接触自然的不同方式，van den Bogerd 等人给学生看同一处校园空间配上不同绿化的版本。'),
      branching: p(
        'Later studies add richer measures to the same design. Cho and Suh changed the colour of a shop interior and recorded eye movements beside the ratings. Tawil and colleagues showed living rooms in virtual reality to compare curved and angular interiors.',
        '后来的研究在同样的设计上加入了更丰富的测量。Cho 和 Suh 改变店铺室内的颜色，在评分之外记录眼动。Tawil 等人在虚拟现实里展示客厅，比较曲线和直角的室内设计。'),
      'people-ai': p(
        'Xing and colleagues take the experiment one step further: participants are first put under stress, then shown interiors with different amounts of natural elements, so recovery is measured and not only reported.',
        'Xing 等人把实验又往前推了一步：先让参与者处于压力之下，再展示自然元素多少不同的室内，恢复因此是测出来的，而不只是自己报告的。'),
    },
    takeaway: p(
      'Prepare the picture versions before anything else. An indoor study stands or falls with images that differ in exactly one thing; the platform then gives each participant one version or all of them in random order.',
      '先把图片的各个版本准备好。室内研究成不成立，取决于几张图是否只差一处；平台再负责让每位参与者看到其中一个版本，或按随机顺序看到全部版本。'),
  },
  window_view: {
    lead: p(
      'A window view is what people see from where they live and work, often for hours a day. This is the youngest of the six lines. It asks what makes a view satisfying, whether a green view supports wellbeing, and how to judge a view before the building exists.',
      '窗景是人在住处和工作的地方看到的景象，常常一看就是几个小时。这是六条线里最年轻的一条。它问的是什么样的窗景让人满意、看得见绿色对身心是否有益，以及楼还没盖起来的时候怎样评价窗景。'),
    eras: {
      branching: p(
        'Within five years the main questions were all on the table. Chung and colleagues modelled how oppressive and noisy a view feels in dense high-rise housing. Elsadek and colleagues measured the body’s response to a green or an urban view, and Soga and colleagues surveyed Tokyo residents during the pandemic about green views and mental health. Kim and colleagues split satisfaction into content, access and privacy and built a design tool on it, and Kent and Schiavon tested whether a small set of criteria predicts which view people prefer.',
        '五年之内，主要的问题都被提了出来。Chung 等人针对高密度高层住宅，建模窗景有多压抑、有多吵。Elsadek 等人测量人看绿地或看城市时身体的反应，Soga 等人在疫情期间调查了东京居民的窗外绿色和心理健康。Kim 等人把满意度拆成内容、可及性和私密性并做成设计工具，Kent 和 Schiavon 检验了一小组标准能不能预测人更喜欢哪个窗景。'),
      'people-ai': p(
        'Peng and colleagues brought the scale of street view research to windows: crowd ratings of views taken from property photographs, extended to a whole city.',
        'Peng 等人把街景研究的规模带到了窗景上：用房产照片里的窗景收集众包评分，再推广到整座城市。'),
    },
    takeaway: p(
      'Say what the view is seen from. Floor height, the window frame and whether the room is shown all change the answer, so keep them the same across your pictures or make them the thing you vary.',
      '说明窗景是从哪里看出去的。楼层高度、窗框和是否拍进室内都会改变回答，所以要么让这些在所有图片里保持一致，要么就把它们作为要比较的变量。'),
  },
};

export const sceneFromDocId = (docId) => {
  const scene = String(docId || '').replace(/^scene-/, '').replace(/-/g, '_');
  return String(docId || '').startsWith('scene-') && SCENE_NOTES[scene] ? scene : null;
};
export const sceneDocId = (scene) => `scene-${scene.replace(/_/g, '-')}`;
