/**
 * What each listed study did and how its template rebuilds it, for the study pages.
 *
 * how: what the original study asked people to do. template: what the template on
 * SP-Survey keeps and where it differs. Both follow the template's own description
 * in the library, which was written from the paper. figure: a figure from the
 * paper, with its source. An open licence is named; any other figure is marked as quoted to explain the study.
 * The template screenshot of every study is /docs/studies/<id>-template.jpg.
 */
const note = (how, howZh, template, templateZh, figure) => ({ how: { en: how, zh: howZh }, template: { en: template, zh: templateZh }, figure });
const fig = (label, en, zh, licence) => ({ label, caption: { en, zh }, licence });
/** A figure from a paper without an open licence, shown at Peter's decision (2026-12-22) to explain the study, with its source. */
const QUOTED = { en: 'shown here to explain the study; rights remain with the authors and the publisher', zh: '此处用于介绍该研究，版权归作者和出版方所有' };

export const STUDY_NOTES = {
  // Streets
  '1972-appleyard-livable': note(
    'In 1969–70 residents of three similar San Francisco streets with light, moderate and heavy traffic (about 2,000, 8,000 and 16,000 vehicles a day) were interviewed for about an hour each, 12 residents per block. The interview covered five things: traffic hazard; stress, noise and pollution; neighbouring and visiting; privacy and home territory; identity and interest.',
    '1969–70 年，研究者访谈了旧金山三条相似街道上的居民，三条街的车流量分别约为每天 2,000、8,000 和 16,000 辆，每个街段 12 人，每次约一小时。访谈围绕五个方面：交通危险；压力、噪声和污染；邻里往来；私密性和“家的范围”；街道的特色和趣味。',
    'Participants answer the key question of each of the five topics in their own words, mark on a diagram of their street block where they live, where friends and acquaintances live, where people gather and how far their home territory reaches, and draw a map of their street. No images are needed. It is self-administered instead of a face-to-face interview.',
    '参与者用自己的话回答五个方面各自的核心问题，在街段示意图上标出自己的家、朋友和熟人的家、人们聚集的地方，以及“家的范围”延伸到哪里，最后画一张自己街道的地图。不需要图片。原研究是面对面访谈，这里改为自己填写。',
    fig('Fig. 7', 'Home territory on the three streets: the area each resident marked as their own, from the light-traffic street (top) to the heavy-traffic street (bottom).', '三条街上的“家的范围”：每位居民标出的属于自己的区域，从车流少的街道（上）到车流多的街道（下）。', QUOTED)),
  '2019-yao-human': note(
    'People scored street views of Wuhan from 0 to 100 on six perceptions (safe, lively, beautiful, wealthy, boring, depressing). A model learned from the scores and suggested scores for the next images, which people then corrected, so the two improved each other.',
    '参与者给武汉的街景在六种感知上打 0–100 分（安全、活力、美观、富裕、无聊、压抑）。模型从这些评分中学习，并为后面的图片给出建议分，人再修正，人和模型由此相互改进。',
    'Participants score 30 street views on the six perceptions with sliders. The images are new Baidu street views of Wuhan chosen for the template, not the paper\'s own, and no model suggests scores.',
    '参与者用滑块给 30 张街景在六种感知上打分。图片是为模板新选的武汉百度街景，不是论文原图；也没有模型给出建议分。',
    fig('Fig. 3', 'The scoring loop: the model recommends a score for each street view, the person accepts it or scores again, and the model is retrained on the result.', '评分循环：模型为每张街景给出建议分，人接受或重新打分，模型再用结果重新训练。', QUOTED)),
  '2021-ito-assessing': note(
    'The study built a bikeability index of 34 indicators for Singapore and Tokyo from street view images, OpenStreetMap and other data. For the perception part, 400 random Google Street View images per city were each rated on Amazon Mechanical Turk by at least eight people, from 0 to 10, on seven items: attractiveness for cycling, spaciousness, cleanliness, building design, safety as a cyclist, beauty and attractiveness for living.',
    '研究用街景图像、OpenStreetMap 等数据，为新加坡和东京建立了一个含 34 项指标的骑行友好度指数。感知部分在 Amazon Mechanical Turk 上进行：每个城市随机抽 400 张谷歌街景，每张至少由 8 人在七个项目上打 0–10 分：是否适合骑行、宽敞、整洁、建筑设计、骑行安全、美观、是否适合居住。',
    'Participants see 20 street views drawn at random from 81 (Singapore 39, Tokyo 42) and move seven sliders for each, then answer an attention check and how often they cycle. Items and scale are the paper\'s; the images are new Google Street View views.',
    '参与者从 81 张街景（新加坡 39、东京 42）中随机看到 20 张，每张拖动七个滑块，最后回答一道注意力检查题和骑行频率。题目和量表与论文一致；图片是新取的谷歌街景。',
    fig('Fig. 1', 'An urban setting and one of its street-level views, with the elements that matter for cycling.', '一处城市环境和对应的一张街景，以及其中和骑行有关的要素。', QUOTED)),
  '2022-qiu-subjective': note(
    'Designers compared pairs of Shanghai street views on four urban design qualities (enclosure, human scale, complexity, imageability) and on safety. The resulting scores were set beside measures computed from the images to see which explains housing prices better.',
    '设计专业人员成对比较上海街景，评价四种城市设计品质（围合感、人的尺度、复杂性、可意象性）和安全感。得到的分数再和图像算出的客观指标放在一起，比较哪一个更能解释房价。',
    'Raters compare 12 pairs per quality, each with its definition shown, and the platform scores images with TrueSkill. The images are new Baidu street views of Shanghai, not the paper\'s own.',
    '参与者在每种品质上比较 12 对街景，页面同时给出该品质的定义，平台用 TrueSkill 给图片计分。图片是新取的上海百度街景，不是论文原图。',
    fig('Fig. 4', 'Collecting perceptions: the questions of the online survey, examples of high and low scores, and the distribution of predicted scores.', '收集感知：在线问卷的问题、高分和低分示例，以及预测分数的分布。', QUOTED)),
  '2025-quintana-specs': note(
    'A street view perception survey with 1,000 participants from five countries and 45 nationalities, balanced by demographics. Besides the six usual indicators (safe, lively, wealthy, beautiful, boring, depressing) it added four new ones (live nearby, walk, cycle, green), and asked about gender, age, income, education, race and ethnicity, and personality.',
    '一项街景感知调查，1,000 名参与者来自五个国家、45 种国籍，人口特征保持均衡。除了常用的六个指标（安全、活力、富裕、美观、无聊、压抑），还新增了四个（愿意住在附近、步行、骑行、绿色），并询问了性别、年龄、收入、教育、种族和性格。',
    'Participants answer the demographic questions, then compare pairs of street views on each indicator, with a "both are the same to me" option.',
    '参与者先回答人口特征问题，然后在每个指标上成对比较街景，可以选“两张对我来说一样”。',
    fig('Fig. 1', 'The gap the study addresses and its method: data collection in five countries, the perception survey, and comparison across groups.', '研究要补的空白和方法：五个国家的数据收集、感知调查，以及不同人群之间的比较。', 'CC BY 4.0 (arXiv:2505.12758)')),
  '2025-zhang-which': note(
    'Volunteers compared pairs of street views and chose which place looks safer. Their votes formed an anchor set of scored images, which was then used to test whether multimodal large language models (GPT-4o and others) judge safety as people do. Each image is scored as wins minus losses.',
    '志愿者成对比较街景，选出哪一个地方看起来更安全。这些投票构成一组带分数的“锚定”图片，用来检验多模态大模型（GPT-4o 等）对安全感的判断是否和人一致。每张图的得分是胜出次数减去落败次数。',
    'Participants read the paper\'s safety criteria (9 safe and 11 dangerous cues) and judge 30 pairs of Osaka street views, with a "cannot compare" option. The images are 64 Google Street View views of Osaka, not the original set; the paper\'s main anchor set was 1,000 images of Chengdu.',
    '参与者先读论文给出的安全判断依据（9 条安全线索、11 条危险线索），再判断 30 对大阪街景，可以选“无法比较”。图片是 64 张大阪谷歌街景，不是原始图片；论文的主要锚定集是 1,000 张成都图片。',
    fig('Fig. 1', 'Two ways to get safety scores: people compare pairs of street views (a), or a multimodal large language model is given two street views and asked the same question (b).', '获得安全感分数的两种方式：人成对比较街景（a），或把两张街景交给多模态大模型，问同样的问题（b）。', 'CC BY 4.0 (arXiv:2407.19719)')),

  // Neighbourhoods and public spaces
  '1960-lynch-city': note(
    'Residents were interviewed in an office about their city: what first comes to mind, a sketch map drawn from memory, a detailed description of their usual trip, and the elements they find most distinctive. Lynch classified everything drawn and mentioned into paths, edges, districts, nodes and landmarks, and counted how many people included each element to get the public image of the city.',
    '研究者在办公室里访谈居民对自己城市的印象：最先想到什么，凭记忆画一张草图，详细描述平常出行的路线，以及觉得最有特点的元素。Lynch 把人们画出和提到的内容归为路径、边界、区域、节点、地标五类，统计每个元素被多少人提到，得出城市的公共意象。',
    'A self-administered version of that interview. Participants name their city, write what comes to mind, draw a sketch map on screen with name labels (the drawing order is stored), mark north, describe their usual trip and the most distinctive elements, and say how easy the city is to find one\'s way in. Answers are typed instead of recorded with follow-up questions.',
    '这是那次访谈的自填版本。参与者写下自己的城市和最先想到的内容，在屏幕上画草图并标注名称（绘制顺序会被记录），标出北向，描述平常的出行路线和最有特点的元素，并回答在这座城市里是否容易找到路。回答是打字输入，没有访谈员追问。'),
  '1980-russell-affective': note(
    'People looked at a photograph of a place and rated how accurately each of a list of words describes it, on a scale from 1 (extremely inaccurate) to 8 (extremely accurate). The words fall on two axes, pleasant–unpleasant and arousing–sleepy, which together describe the affective quality of any place.',
    '参与者看一张场所的照片，在 1（极不准确）到 8（极其准确）的量表上，评价一组词各自在多大程度上描述了这个地方。这些词落在两条轴上：愉悦–不愉悦、唤醒–困倦，两条轴合起来可以描述任何场所的情感品质。',
    'As in the paper\'s Study 3, each participant gets one photograph at random from 20 and rates 20 words (10 per axis) with the paper\'s instructions. The photographs are Google Street View views of 20 kinds of place around Vancouver, not the paper\'s prints.',
    '和论文的研究三一样，每位参与者随机得到 20 张照片中的一张，按论文的指导语评价 20 个词（每条轴 10 个）。照片是温哥华周边 20 种场所的谷歌街景，不是论文原来的照片。',
    fig('Fig. 2', 'Eight descriptors of how a place feels, arranged in a circle around the two axes pleasant–unpleasant and arousing–sleepy.', '描述场所感受的八个词，围绕“愉悦–不愉悦”和“唤醒–困倦”两条轴排成一圈。', QUOTED)),
  '2003-saelens-neighborhood': note(
    'The paper introduced the Neighborhood Environment Walkability Scale (NEWS) and tested it with 107 adults from a high-walkability and a low-walkability neighbourhood in San Diego. They filled in NEWS and questions on walking and exercise, wore an accelerometer for 7 days, and filled in NEWS again about a week later.',
    '这篇论文提出了社区环境步行性量表（NEWS），并在圣迭戈一个高步行性社区和一个低步行性社区的 107 名成年人中检验。他们填写 NEWS 以及步行和运动的问题，佩戴加速度计 7 天，约一周后再填一次 NEWS。',
    'A questionnaire without images. NEWS is copied word for word from the authors\' public form: residential density, land use mix (walking time to 23 kinds of stores and facilities), access to services, street connectivity, places for walking and cycling, aesthetics, traffic safety, crime safety and neighbourhood satisfaction.',
    '一份不含图片的问卷。NEWS 逐字取自作者公开的表格：居住密度、土地利用混合度（步行到 23 类商店和设施的时间）、服务可达性、街道连通性、步行和骑行设施、美观、交通安全、治安，以及社区满意度。'),
  '2016-middel-outdoor': note(
    '1,284 people were surveyed on a pedestrian mall in Tempe, Arizona, across four seasons, standing in full sun, under photovoltaic canopies or under trees. Each person reported thermal sensation on a 9-point scale from very cold to very hot, comfort, whether they would prefer it cooler or warmer, and where they had been in the last 5 and 30 minutes.',
    '研究者在美国亚利桑那州 Tempe 的一条步行街上，四个季节共调查了 1,284 人，他们当时在阳光下、光伏遮阳棚下或树下。每个人回答：九级热感觉（从很冷到很热）、舒适程度、希望更凉还是更暖，以及过去 5 分钟和 30 分钟在哪里。',
    'The same on-site questionnaire, 3–5 minutes on a phone. The researcher gives each location a code and the page stamps the time, so answers can be linked to your own weather measurements.',
    '同一份现场问卷，在手机上 3–5 分钟完成。研究者给每个地点一个编号，页面会记录作答时间，方便和你自己的气象测量对应起来。',
    fig('Fig. 1', 'Where the survey took place: Tempe in Arizona, the university campus, and the solar canopies that shade the mall.', '调查地点：亚利桑那州的 Tempe、大学校园，以及为步行街遮阳的光伏棚。', 'CC BY 4.0')),
  '2021-mitchell-soundscape': note(
    '1,136 questionnaires were collected in 13 public spaces in London and Venice following ISO/TS 12913-2. People who were in the space noted the sounds they heard, rated how much they heard traffic noise, other noise, human sounds and natural sounds, and rated eight qualities of the soundscape such as pleasant, chaotic, vibrant and calm.',
    '研究者按 ISO/TS 12913-2，在伦敦和威尼斯的 13 个公共空间收集了 1,136 份问卷。在场的人写下听到的声音，评价交通噪声、其他噪声、人声和自然声各有多明显，并评价声景的八种品质，例如愉悦、混乱、有活力、平静。',
    'The same questionnaire on a phone. The page turns the eight answers into the two ISO scores, pleasantness and eventfulness, and shows the participant where the place sits. The full protocol also had binaural recordings and more questions, which are not included.',
    '同一份问卷，在手机上完成。页面把八个回答换算成 ISO 的两个分数（愉悦度和事件感），并向参与者展示这个地方落在哪里。完整的原方案还包括双耳录音和更多问题，模板没有包含。',
    fig('Fig. 1', 'The flow of the study: on-site questionnaires and recordings in 2019, recordings during the 2020 lockdown, and the models that connect them.', '研究流程：2019 年的现场问卷和录音、2020 年封锁期间的录音，以及把它们联系起来的模型。', 'CC BY 4.0')),
  '2021-navarretehernandez-perceived': note(
    'An image-based randomised controlled trial run on a tablet outside the LSE Library in London. Photographs of six public spaces were each edited to add or remove one thing: graffiti, a public toilet, or a continuous solid wall. Each person saw one version of each place, chosen at random, and said how safe they would feel walking there alone, from 1 to 10.',
    '一项基于图片的随机对照实验，在伦敦政治经济学院图书馆外用平板电脑进行。六处公共空间的照片各被修改了一处：去掉涂鸦、增加公共厕所，或去掉连续的实墙。每个人在每个地点随机看到其中一个版本，回答独自走在那里会觉得多安全（1–10）。',
    'The same design online: the registration questions, then six places in random order, each shown as the control or the treated image at random. Order and version are recorded with each rating, so effects can be compared by gender. The images are the paper\'s photo-simulations at the size printed in its Figure 1.',
    '在线上还原同样的设计：先填登记问题，然后六个地点随机排序，每个地点随机显示对照图或改造图。顺序和版本随每个评分一起记录，可以按性别比较效果。图片是论文图 1 中的模拟照片，大小与印刷版相同。',
    fig('Fig. 1', 'The six pairs of photo-simulations: control on the left, treatment on the right, for graffiti, public toilets and solid walls.', '六组模拟照片：左为对照、右为改造，分别针对涂鸦、公共厕所和实墙。', QUOTED)),

  // Nature and landscape
  '1976-daniel-scenic': note(
    'Observers looked at colour slides of forest areas one at a time, in random order, and rated each from 0 (very low scenic quality) to 9 (very high). The ratings were then standardised for each observer into Scenic Beauty Estimates, so areas can be compared even when observers use the scale differently.',
    '观察者一张一张地看森林区域的彩色幻灯片，顺序随机，每张打 0（风景质量很低）到 9（很高）分。评分再按每位观察者做标准化，换算成风景美学估计值（SBE），这样即使每个人用量表的方式不同，各个区域也能比较。',
    'Participants rate forest photographs one at a time from 0 to 9. The images are the photographs printed in the report (a US government work, in the public domain), in black and white as printed: one per study area instead of about 25 slides per area.',
    '参与者一张一张地给森林照片打 0–9 分。图片是报告中印出的照片（美国政府作品，属于公有领域），和印刷版一样是黑白的：每个研究区域一张，而不是原来的每个区域约 25 张幻灯片。'),
  '1995-kaplan-art': note(
    'A theory paper, not an experiment. Kaplan proposed that directed attention tires with use and recovers in settings with four properties: being away, fascination, extent and compatibility. Natural settings tend to have all four.',
    '这是一篇理论文章，不是实验。Kaplan 提出：定向注意力用久了会疲劳，而在具备四种特性的环境里可以恢复：远离、魅力、延展、相容。自然环境往往四种都具备。',
    'The template turns the four properties into a survey of street scenes: participants study a scene and rate it on being away, fascination, extent and compatibility, then compare scenes for how restorative they are. This application to streets is the template\'s, not the paper\'s.',
    '模板把这四种特性做成了一份街道场景问卷：参与者观察一个场景，评价它的远离、魅力、延展和相容程度，再比较不同场景的恢复作用。把理论用在街道上是模板的做法，不是论文原有的。',
    fig('Fig. 1', 'Three ways in which demands, stress and unpleasant stimuli can lead to worse performance, as set out in the paper.', '论文梳理的三条路径：任务要求、压力和令人不适的刺激怎样导致表现变差。', QUOTED)),
  '2003-herzog-searching': note(
    '352 undergraduates saw slides of field and forest settings in group sessions. Each group rated every setting on one variable only: preference, or one of the predictors such as coherence, complexity, mystery and legibility. Settings, not people, were the unit of analysis: the mean ratings of each setting were correlated across variables.',
    '352 名本科生分组观看田野和森林场景的幻灯片。每组只在一个变量上给所有场景打分：偏好，或某个预测因素，例如连贯性、复杂性、神秘性、可读性。分析单位是场景而不是人：把每个场景在各个变量上的平均分做相关。',
    'Each participant sees 40 photographs (15 field, 25 forest) and rates all of them on one of eight variables, assigned at random, with the paper\'s definitions and its five-letter scale. The original slides are not available, so openly licensed photographs with the same mix are used.',
    '每位参与者看 40 张照片（田野 15 张、森林 25 张），在随机分到的八个变量之一上给全部照片打分，定义和五级字母量表都沿用论文。原始幻灯片无法获得，所以用了类型比例相同的开放授权照片。',
    fig('Fig. 1', 'Settings chosen to be high in both coherence and landmarks.', '连贯性和地标程度都高的场景示例。', QUOTED)),
  '2014-berman-natural': note(
    'In one experiment people arranged 15 pictures of small urban parks at a time on a screen by dragging, so that distance showed how different the pictures seemed; the main dimension that came out tracked naturalness. In another, people rated how natural each of 307 images looked from 1 (very manmade) to 7 (very natural). Naturalness went with simple image features such as hue, variation in saturation and the density of straight edges.',
    '在一个实验里，参与者每次把 15 张城市小公园的图片拖到屏幕上摆放，用距离表示图片之间有多不同；得出的主要维度正好对应“自然程度”。在另一个实验里，参与者给 307 张图片的自然程度打分，从 1（非常人工）到 7（非常自然）。自然程度和色相、饱和度变化、直线边缘密度这些简单的图像特征有关。',
    'Both tasks with the authors\' own 307 images: each participant arranges 4 boards of 15 park pictures, writes what they went by, then rates 60 pictures for naturalness. The position of every picture is saved, so distances can be computed.',
    '两个任务都保留，用的是作者自己的 307 张图片：每位参与者摆放 4 组、每组 15 张公园图片，写下摆放时依据的是什么，再给 60 张图片的自然程度打分。每张图片的位置都会保存，可以算出距离。',
    fig('Fig. 2', 'Pictures placed by the first two dimensions that came out of people\'s arrangements. Greener, more natural scenes sit on one side and built scenes on the other.', '按人们摆放结果得出的前两个维度排列的图片。更绿、更自然的场景在一侧，人工建成的场景在另一侧。', 'CC BY 4.0')),
  '2016-schirpke-alpine': note(
    '967 people in five Alpine valleys in Tyrol and South Tyrol filled in a photo questionnaire on site. They rated 24 panoramic photographs of Alpine landscapes (pastures, forests, meadows, villages, rivers, scree slopes) from 1 (I don\'t like it at all) to 10 (I like it very much). The ratings were then used to model aesthetic value across the region.',
    '在蒂罗尔和南蒂罗尔的五个阿尔卑斯山谷，967 人在现场填写了一份照片问卷。他们给 24 张阿尔卑斯山全景照片（牧场、森林、草地、村庄、河流、碎石坡）打分，从 1（完全不喜欢）到 10（非常喜欢）。这些评分随后用来为整个区域的美学价值建模。',
    'The same 24 photographs, four per page in the original order, with the same scale and six personal questions. The published mean rating of each picture is included for comparison. It runs on the web instead of on paper.',
    '同样的 24 张照片，每页四张，顺序与原问卷相同，量表和六个个人问题也相同。每张照片在论文中公布的平均分随模板提供，便于对照。原研究用纸质问卷，这里是网页。',
    fig('Fig. 2', 'Some of the landscapes used in the questionnaire, with their picture numbers.', '问卷中使用的部分景观及其图片编号。', 'CC BY-NC-ND 4.0, shown whole and unchanged')),
  '2017-seresinhe-scenic': note(
    'On the website Scenic-Or-Not, volunteers rated photographs taken all over Great Britain from 1 (not scenic) to 10 (very scenic). The study used ratings of about 217,000 images to learn which features of a place go with being scenic, and trained a neural network to predict the rating of new photographs.',
    '在 Scenic-Or-Not 网站上，志愿者给拍摄于英国各地的照片打分，从 1（不好看）到 10（风景很好）。研究用约 217,000 张图片的评分，分析场所的哪些特征和“风景好”有关，并训练神经网络预测新照片的评分。',
    'Participants rate 30 photographs drawn at random from 82 real Scenic-Or-Not images that cover the whole range of crowd ratings.',
    '参与者从 82 张真实的 Scenic-Or-Not 图片中随机看 30 张并打分，这 82 张覆盖了众包评分从低到高的整个范围。',
    fig('Fig. 1', 'Scenic and unscenic images from across Great Britain, with the place categories and scene attributes a neural network assigns to each.', '英国各地风景好和不好的图片示例，以及神经网络给每张图识别出的场所类别和场景属性。', 'CC BY 4.0; photographs © Geograph contributors, CC BY-SA 2.0')),
  '2019-grassini-grassini': note(
    'In a laboratory, 32 students watched blocks of photographs of natural and urban scenery while their brain activity was recorded. Each photograph appeared for 1.2 seconds; some were followed by the question "How relaxing did you find the last image?", answered from 1 to 9. After every block they did a memory task, repeating lists of digits backwards. Natural scenery was rated more relaxing and placed a lower load on attention.',
    '在实验室里，32 名学生观看一组组自然和城市景观的照片，同时记录脑电。每张照片呈现 1.2 秒；部分照片之后会问“你觉得上一张图片有多放松？”，用 1–9 回答。每组结束后做一个记忆任务：倒着复述数字串。自然景观被评为更放松，占用的注意力也更少。',
    'The behavioural part online: four blocks of photographs with the same timing, the relaxation question, and the backward digit task after each block. Brain recording is not included.',
    '线上还原行为部分：四组照片，呈现时间相同，有放松程度的提问，每组之后做倒背数字任务。不包含脑电记录。',
    fig('Fig. 1', 'The sequence of one trial (a photograph for 1.2 seconds, sometimes followed by the rating question) and examples of the natural and urban photographs.', '一次试验的顺序（照片呈现 1.2 秒，有时接着问评分题），以及自然和城市照片的示例。', QUOTED)),
  '2022-stobbe-birdsongs': note(
    'An online experiment with 295 participants. Each person rated their mood and paranoia, listened through headphones to one of four 6-minute soundscapes chosen at random (traffic noise or birdsong, each with low or high diversity), and rated mood and paranoia again. Birdsong reduced anxiety and paranoia; traffic noise increased depression.',
    '一项 295 人参加的在线实验。每个人先评价自己当下的情绪和偏执感，再戴耳机听随机分到的四段 6 分钟声景之一（交通噪声或鸟鸣，各有低多样性和高多样性两种），然后再评价一次。鸟鸣降低了焦虑和偏执感，交通噪声提高了抑郁感。',
    'The same sequence with the authors\' own four recordings. The player cannot be skipped and the page records how many seconds were actually played.',
    '同样的流程，用的是作者自己的四段录音。播放不能跳过，页面会记录实际播放了多少秒。',
    fig('Fig. 1', 'Mood and paranoia before and after listening, for the four soundscapes.', '四种声景下，聆听前后的情绪和偏执感。', 'CC BY 4.0')),

  // Building exteriors
  '2018-grebenkina-building': note(
    'In one of the paper\'s experiments, 27 people rated 50 greyscale photographs of building facades, mostly from Vienna and Berlin, on how pleasing, interesting and harmonious they are. Each photograph was rated with one click on a bar. About half of the variation in ratings could be predicted from how evenly the orientations of edges are spread in the image.',
    '在论文的一个实验里，27 人给 50 张建筑立面的灰度照片打分，照片大多来自维也纳和柏林，评价它们有多悦目、有趣、和谐。每张照片在一条横杆上点击一次即完成评分。评分差异中约有一半，可以用图像里边缘方向分布得有多均匀来预测。',
    'The same 50 photographs from the authors, rated in three blocks (pleasing, interesting, harmonious) in random order, with the fixation cross and the click bar of the original. It runs online, so image size varies with the screen.',
    '同样的 50 张照片（由作者提供），分三组评分（悦目、有趣、和谐），顺序随机，保留了原实验的注视点和点击横杆。在线进行，所以图片大小随屏幕而变。',
    fig('Fig. 3', 'Examples of the facade photographs, and how the three ratings relate to the spread of edge orientations.', '立面照片示例，以及三种评分和边缘方向分布之间的关系。', 'CC BY 4.0')),
  '2020-lavdas-organized': note(
    '144 people answered an online survey with seven sets of edited Alpine scenes. Within a set the pictures show the same view changed in one way: a fractal or a rectilinear form added to a valley, ornate or plain buildings added beside a path. For each set people chose the picture they preferred and said why: most beautiful, most interesting, makes more sense, or feels more familiar.',
    '144 人回答了一份在线问卷，其中有七组经过修改的阿尔卑斯山场景。同一组里的图片是同一个画面，只改了一处：山谷里加入分形或直线形体，小路旁加入装饰丰富或朴素的建筑。每组中参与者选出更喜欢的一张，并说明原因：最美、最有趣、更合理，或更熟悉。',
    'The same seven sets with the paper\'s figures. Participants choose a picture and tick at least one reason. The order of pictures within a set is random.',
    '同样的七组，图片来自论文插图。参与者选一张图，并至少勾选一个原因。组内图片顺序随机。',
    fig('Fig. 1', 'One set: a rectilinear form (a) and a fractal form (b) added to the same valley, with the share of people who preferred each and their reasons.', '其中一组：同一个山谷里加入直线形体（a）和分形形体（b），以及选择每一张的人数比例和原因。', 'CC BY 4.0')),
  '2022-xiang-coloured': note(
    'The paper designs high-rise apartment blocks in Trondheim whose facades and balcony railings are clad in coloured photovoltaic panels, and weighs daylight, appearance and energy. For appearance, an online survey showed the same building with three colour strategies side by side and asked which design people prefer.',
    '论文为特隆赫姆的高层公寓设计了用彩色光伏板覆盖的立面和阳台栏板，并同时考虑采光、外观和发电。外观部分通过在线问卷完成：把同一栋楼的三种配色方案并排展示，问人们更喜欢哪一种。',
    'The same survey with the paper\'s design images: participants give gender, age and experience with design or colour, then pick the design they prefer in each of four sets.',
    '同一份问卷，使用论文的设计图：参与者填写性别、年龄和设计或色彩方面的经验，然后在四组方案中各选出更喜欢的一个。',
    fig('Fig. 26', 'One set from the survey: the same building in a yellowish main hue with the three colour strategies for the balcony railings.', '问卷中的一组：同一栋楼采用偏黄的主色，阳台栏板分别用三种配色方案。', QUOTED)),
  '2024-liang-building': note(
    'The study collected people\'s judgements of building exteriors from street view images and used them to train a model, which then scored more than 250,000 building images from Singapore, San Francisco and Amsterdam.',
    '研究用街景图像收集人们对建筑外观的评价，并用这些评价训练模型，再给新加坡、旧金山和阿姆斯特丹的 25 万多张建筑图片打分。',
    'Participants compare two facades at a time and click the one that fits the question better, for qualities such as complex, original, ordered, pleasing and boring.',
    '参与者每次比较两张建筑立面，点击更符合问题的一张，问题涉及复杂、独特、有序、悦目、无聊等品质。',
    fig('Fig. 3', 'The two kinds of question on the survey platform: comparing two facades, and rating the architectural style of one facade.', '问卷平台上的两类问题：比较两张立面，以及评价一张立面的建筑风格。', QUOTED)),

  // Interiors
  '2014-von-furnishing': note(
    'People looked into two 1:10 scale models of the same square room, one empty and one furnished with grey blocks standing for furniture. They estimated the width, depth and height of the room and judged how spacious it is on a 10-point scale. Half of them had a silhouette of a person on the rear wall as a cue for size.',
    '参与者分别观察同一个方形房间的两个 1:10 模型：一个是空的，一个摆了代表家具的灰色方块。他们估计房间的宽、深、高，并在十级量表上判断有多宽敞。其中一半人能在后墙上看到一个人形剪影，作为判断尺寸的参照。',
    'The paper\'s own photographs of the two model rooms, each from three viewing directions, shown on screen instead of through the viewport of the real models. Participants are assigned at random to the cue or no-cue condition and to one of two orders.',
    '使用论文里两个模型房间的照片，每个房间三个观看方向，在屏幕上展示，而不是透过真实模型的观察口。参与者被随机分到有参照或无参照的条件，以及两种顺序之一。',
    fig('Fig. 3', 'The furnished and the unfurnished model room from three viewing directions, with and without the silhouette.', '有家具和无家具的模型房间，三个观看方向，有和没有人形剪影。', 'CC BY 4.0')),
  '2016-nejati-restorative': note(
    'Photographs of two real hospital staff break rooms were edited into five versions each: the original, with an indoor plant, with a nature artwork, with a window view, and with a balcony. Nurses rated each version from 0 to 10 for how well the room would relieve stress and help them feel refreshed.',
    '两间真实的医院员工休息室的照片，各被修改成五个版本：原样、加室内绿植、加自然题材的画、加窗景、加阳台。护士给每个版本打 0–10 分，评价这个房间在多大程度上能缓解压力、让人恢复精神。',
    'Participants see each set of five photographs side by side in random order and rate each from 0 to 10; photographs can be enlarged. Only the visual assessment and the demographic questions of the original nurse survey are included.',
    '参与者并排看到每组五张照片（顺序随机），逐张打 0–10 分；照片可以点击放大。模板只包含原护士问卷里的视觉评价和人口特征问题。',
    fig('Fig. 2', 'The first set: the original break room, followed by the versions with an indoor plant, a nature artwork, a window view and a balcony.', '第一组：原始休息室，以及加室内绿植、自然题材的画、窗景和阳台的版本。', QUOTED)),
  '2018-van-greenery': note(
    '722 Dutch students each saw one randomly assigned version of four university spaces: a lecture hall, a classroom, a study area and an outdoor space. Each version was the same photograph, edited by an architect to add a colourful poster, a nature poster, a green wall, plants, seating or greenery. Students rated how pleasant and attractive the setting is and, for the outdoor space, how well they would recover there.',
    '722 名荷兰学生各自看到四处校园空间（阶梯教室、教室、自习区、室外空间）的一个随机版本。每个版本都是同一张照片，由建筑师修改，加入彩色海报、自然海报、绿墙、盆栽、座椅或绿化。学生评价这个环境有多舒适、多有吸引力；对室外空间，还评价在那里能恢复到什么程度。',
    'The ten design photographs printed in the paper, with the paper\'s preference and restoration items on the same 0–4 scale. Each space has its own image folder, so you can add your own designs.',
    '使用论文里印出的十张设计照片，以及论文的偏好和恢复题目，量表同为 0–4。每处空间有各自的图片文件夹，可以加入你自己的设计。',
    fig('Fig. 1', 'Examples of the indoor designs: a lecture hall, a classroom and a study area, each with and without greenery.', '室内设计示例：阶梯教室、教室和自习区，各有带绿化和不带绿化的版本。', 'CC BY 4.0')),
  '2020-cho-retail': note(
    '26 interior design students looked at renderings of one clothing store in a high-luxury and a low-luxury colour combination, each applied to the floor, walls and furniture in six ways. For each set they viewed every rendering, then picked the most and least luxurious store and the store they would most and least like to stay in, and gave reasons. An eye tracker recorded where and how long they looked.',
    '26 名室内设计专业学生观看同一家服装店的效果图，店铺有高奢华感和低奢华感两套配色，每套配色以六种方式用在地面、墙面和家具上。对每一组，他们先逐张观看，再选出最奢华和最不奢华的店，以及最想和最不想停留的店，并说明理由。眼动仪记录了他们看哪里、看多久。',
    'The paper\'s 12 renderings with the same timed viewing (20 seconds each) and the same choices. Reasons are typed. There is no eye tracking.',
    '使用论文的 12 张效果图，观看时间（每张 20 秒）和选择题与原研究相同。理由用打字输入。没有眼动记录。',
    fig('Table 1 and Fig. 2', 'The store, the two colour combinations and the six ways each was applied; below, the steps of the experiment.', '店铺、两套配色及各自的六种用法；下方是实验步骤。', 'CC BY 4.0')),
  '2021-tawil-curved': note(
    'People explored four living rooms in virtual reality. The rooms differ only in contour (angular or curved windows, furniture and patterns) within two styles, modern and classic. After each room they rated how the room felt, their own mood and how restorative the room was.',
    '参与者在虚拟现实里依次体验四个客厅。房间只在轮廓上不同（窗、家具和图案是直角还是曲线），分为现代和古典两种风格。每看完一个房间，他们评价房间给人的感受、自己当下的情绪，以及房间的恢复作用。',
    'The paper\'s own views of the four rooms as still pictures. Participants look at each room for 60 seconds in one of the paper\'s four orders and answer the same scales with the picture still visible.',
    '使用论文里四个房间的画面，以静态图片呈现。参与者按论文的四种顺序之一，每个房间看 60 秒，然后在图片仍然可见的情况下回答同样的量表。',
    fig('Fig. 1', 'The four virtual living rooms: modern above, classic below; angular on the left, curved on the right.', '四个虚拟客厅：上排现代风格、下排古典风格；左列直角、右列曲线。', 'CC BY 4.0')),
  '2025-xing-biophilic': note(
    '255 people took part online. A classroom, a corridor and a staircase were rendered at four levels of biophilic design, from none to plants, green walls and views of trees. Each round began with a short mental arithmetic test under unpleasant noise to raise stress. People then rated their mood, viewed the three interiors of one level, and rated their mood again. Mood fell at the level without nature and rose with each level added.',
    '255 人在线参加。教室、走廊和楼梯间被渲染成四个亲自然设计等级，从没有任何自然元素，到有绿植、绿墙和窗外的树。每一轮先做一段带刺耳噪声的心算测试来制造压力，然后评价情绪，观看某一等级的三处室内，再评价一次情绪。没有自然元素的等级让情绪下降，每增加一级情绪都上升。',
    'The same four rounds with the paper\'s renderings: the arithmetic test, eight mood words before and after viewing, and whether the designs were liked.',
    '同样的四轮，使用论文的效果图：心算测试、观看前后各评价八个情绪词，以及是否喜欢这些设计。',
    fig('Fig. 2', 'The three interiors at the four levels of biophilic design, from level 0 (none) to level 3 (nature in the space).', '三处室内在四个亲自然设计等级下的效果，从 0 级（没有）到 3 级（空间里有自然）。', 'CC BY 4.0')),

  // Window views
  '2019-chung-oppressive': note(
    'In a laboratory, people imagined sitting in the living room of a flat in a dense Hong Kong high-rise estate and looked at 12 projected window views. The views varied in three things: the distance to the opposite block, the gap of sky between buildings, and greenery in the foreground. Each view was rated for how oppressive it feels. A second stage added road traffic noise in virtual reality.',
    '在实验室里，参与者想象自己坐在香港高密度高层住宅的客厅里，观看 12 幅投影的窗景。窗景在三个方面有变化：到对面楼的距离、楼与楼之间露出的天空，以及前景的绿化。每幅窗景都要评价有多压抑。第二阶段在虚拟现实中加入了道路交通噪声。',
    'The first stage online: the paper\'s 12 views one at a time in random order, each rated for oppressiveness, fascination and compatibility. The paper does not print the exact wording of the items, so they are reconstructed from its description.',
    '线上还原第一阶段：论文的 12 幅窗景逐幅随机呈现，每幅评价压抑感、魅力和相容性。论文没有给出题目的原文，所以题目是按论文的描述重建的。',
    fig('Fig. 1', 'The 12 window views, combining distance to the opposite block (D), the gap of sky (S) and foreground greenery (G).', '12 幅窗景，由到对面楼的距离（D）、露出的天空（S）和前景绿化（G）组合而成。', QUOTED)),
  '2020-elsadek-window': note(
    'Participants sat at a window on the 21st floor of a tower in Shanghai and looked for several minutes at a park or at office towers, while brain activity, heart rate variability and skin conductance were recorded. After each view they rated how they felt on pairs of words such as comfortable–uncomfortable and relaxed–awakening.',
    '参与者坐在上海一座高楼 21 层的窗边，看几分钟公园或写字楼，同时记录脑电、心率变异性和皮肤电。每看完一个窗景，他们用成对的词评价自己的感受，例如舒适–不舒适、放松–清醒。',
    'After a short eyes-closed rest, participants look at the paper\'s two photographs for 3 minutes each in random order and rate seven pairs of words. Photographs replace the real window, and there is no physiological recording.',
    '短暂闭眼休息后，参与者按随机顺序各看 3 分钟论文里的两张照片，并评价七对词。用照片代替了真实的窗户，没有生理记录。',
    fig('Fig. 1', 'The two views: the window onto a green space (A) and onto urban space (B).', '两个窗景：面向绿地（A）和面向城市（B）。', QUOTED)),
  '2021-soga-a': note(
    'In 2020, during Japan\'s COVID-19 state of emergency, 3,000 adults in Tokyo answered an online survey. It asked how often they visited green space, whether they have a green view from the room where they spend most of their time at home, and measured self-esteem, happiness, loneliness, life satisfaction, depression and anxiety.',
    '2020 年日本新冠紧急状态期间，东京的 3,000 名成年人回答了一份在线问卷。问卷询问他们去绿地的频率、在家里待得最久的房间能不能看到绿色，并测量了自尊、幸福感、孤独感、生活满意度、抑郁和焦虑。',
    'A questionnaire without images: the paper\'s three nature questions and its lifestyle and background questions word for word, with the public scales it used.',
    '一份不含图片的问卷：论文的三个自然接触问题、生活方式和背景问题都逐字保留，并配上论文使用的公开量表。',
    fig('Fig. 3', 'How strongly a green view, greenspace use and background factors relate to self-esteem, life satisfaction, happiness, loneliness, and depression and anxiety.', '窗外绿景、绿地使用和背景因素，与自尊、生活满意度、幸福感、孤独感以及抑郁和焦虑的关联强度。', QUOTED)),
  '2022-kim-window': note(
    'People imagined that each image was the view from their living room and rated it on four criteria with sliders from −5 to +5: what they see in the view, whether the window gives enough access to it, privacy, and an overall rating. The ratings trained Seemo, a tool that predicts view satisfaction early in design.',
    '参与者把每张图想象成自家客厅的窗景，用 −5 到 +5 的滑块在四个方面打分：看到的内容、窗户是否让人看得够、私密性，以及总体评价。这些评分用来训练 Seemo，一个在设计早期预测窗景满意度的工具。',
    'The same four sliders with the paper\'s own descriptions. Each person rates 30 images drawn at random. The images are not the paper\'s: 16 Google Street View scenes are placed behind 10 window types drawn after the paper\'s Figure 1.',
    '同样的四个滑块，说明文字沿用论文。每人随机评价 30 张图。图片不是论文原图：把 16 个谷歌街景场景放在 10 种窗型后面，窗型参照论文图 1 绘制。',
    fig('Fig. 1', 'The ten window types and the image samples used to evaluate view satisfaction.', '用于评价窗景满意度的十种窗型和图片样本。', 'CC BY-NC-ND 4.0 (arXiv:2204.01164), shown unchanged')),
  '2023-kent-window': note(
    'People compared photographs of window views on a university campus in Singapore in pairs and chose the one they prefer. In a second part they rated single views on 15 questions about restoration and preference, the information the view gives about the environment, and how it makes them feel.',
    '参与者成对比较新加坡一所大学校园里的窗景照片，选出更喜欢的一个。第二部分里，他们就单个窗景回答 15 个问题，涉及恢复作用和偏好、窗景提供的环境信息，以及带来的感受。',
    'The paper\'s nine photographs. Each participant gets one of three parts at random: the paired choices, or one of two sets of four views rated on the 15 questions in the paper\'s wording.',
    '使用论文的九张照片。每位参与者随机得到三个部分之一：成对选择，或两组（各四个窗景）之一，用论文原文的 15 个问题评价。',
    fig('Fig. 2', 'The window views used in the study, with the distance to what is seen and the kind of content in each.', '研究使用的窗景，以及每个窗景中景物的距离和内容类型。', QUOTED)),
  '2026-peng-city': note(
    'The study collected crowd judgements of window views taken from real-estate photographs and used them to estimate how window views are perceived across a whole city.',
    '研究用房产照片中的窗景收集众包评价，并据此估计整座城市的窗景感知。',
    'Participants compare two window views at a time on six dimensions: preference, monotony, quietness, extensiveness, vividness and oppressiveness.',
    '参与者每次比较两个窗景，共六个维度：偏好、单调、安静、开阔、生动、压抑。',
    fig('Fig. 4', 'The web survey: six questions appear at random, and a pair of window views is shown for each.', '网页问卷：六个问题随机出现，每次展示一对窗景。', QUOTED)),
};
