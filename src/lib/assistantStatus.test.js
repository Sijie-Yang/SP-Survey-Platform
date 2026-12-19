import { firstRunStage, liveProgressLine, localizeLoadingStatus, replyWithLive, toolLabel, toolSummaryText } from './assistantStatus';
import { adminI18n } from '../contexts/adminI18n';

const zh = adminI18n.zh;
const en = adminI18n.en;

test('a tool is named by what it does, in the interface language', () => {
  expect(localizeLoadingStatus('Using sp_scheme_write_page…', zh)).toBe('正在写参与者页面…');
  expect(localizeLoadingStatus('Using survey_get_draft…', zh)).toBe('正在读取当前问卷…');
  expect(localizeLoadingStatus('Using sp_scheme_write_page…', en)).toBe('Writing the participant page…');
  expect(localizeLoadingStatus('Using survey_apply_operations.', en)).toBe('Changing the survey…');
});

test('steps and fixed lines are translated; an unknown tool keeps its name', () => {
  expect(localizeLoadingStatus('Working on step 3…', zh)).toBe('正在执行第 3 步…');
  expect(localizeLoadingStatus('Verifying saved draft…', zh)).toBe('正在核对刚保存的草稿…');
  expect(localizeLoadingStatus('Queued…', zh)).toBe('已排队，等待开始…');
  expect(localizeLoadingStatus('Using survey_export_project…', zh)).toBe('正在调用 survey_export_project…');
  // A tool with a label in the step list is named by it, not by its internal name.
  expect(localizeLoadingStatus('Using survey_set_recruitment…', zh)).toBe('正在设置招募平台…');
  expect(localizeLoadingStatus('Using survey_organize_media…', en)).toBe('Tidy the image library…');
  expect(localizeLoadingStatus('Using survey_publish…', zh)).toBe('正在发布问卷…');
  // Nothing is deleted before the researcher confirms: the line does not say "deleting".
  expect(localizeLoadingStatus('Using survey_delete_media…', zh)).toBe('正在处理图片库…');
  expect(localizeLoadingStatus('Using survey_delete_media…', en)).toBe('Working on the image library…');
  expect(localizeLoadingStatus('', zh)).toBe('');
  expect(localizeLoadingStatus('Using survey_get_draft…')).toBe('Using survey_get_draft…');
});

test('the live line says what the AI is doing right now, in plain words', () => {
  expect(liveProgressLine({ phase: 'thinking', text: '用户要 20 组比较，先调用 sp_scheme_write_page' }, 'zh'))
    .toBe('思考：用户要 20 组比较，先调用 写参与者页面');
  expect(liveProgressLine({ phase: 'thinking', text: '' }, 'zh')).toBe('');
  // Wording the request for the page writer: said so that it also fits a first version.
  expect(liveProgressLine({ phase: 'calling', chars: 1415 }, 'zh')).toBe('正在整理要写的内容 · 1,415 字');
  // Thinking in English is not shown to a researcher who reads Chinese; an English interface shows it.
  expect(liveProgressLine({ phase: 'thinking', text: 'The user wants 20 pairs. Ask one short question — "卡在哪一步？"' }, 'zh')).toBe('');
  expect(liveProgressLine({ phase: 'thinking', text: 'The user wants 20 pairs.' }, 'en')).toBe('Thinking: The user wants 20 pairs.');
  expect(liveProgressLine({ phase: 'writing', why: 'write', round: 0, chars: 3200 }, 'zh')).toBe('正在写页面 · 已写 3,200 字');
  expect(liveProgressLine({ phase: 'writing', why: 'repair', round: 1, chars: 0, problems: 2 }, 'zh')).toBe('平台检查发现 2 处问题，正在修改（第 2 轮）');
  expect(liveProgressLine({ phase: 'writing', why: 'repair', round: 1, chars: 500, problems: 1 }, 'en'))
    .toBe('The platform check found 1 problem; fixing it (round 2) · 500 characters written');
  expect(liveProgressLine({ phase: 'replying', text: '好了' }, 'zh')).toBe('');
  expect(liveProgressLine(null, 'zh')).toBe('');
});

test('steps are named by what they do, and their results are translated', () => {
  expect(toolLabel({ name: 'survey_get_draft' }, 'zh')).toBe('读取问卷');
  expect(toolLabel({ name: 'sp_scheme_write_page' }, 'en')).toBe('Write the participant page');
  expect(toolLabel({ name: 'some_new_tool' }, 'zh')).toBe('some_new_tool');
  expect(toolSummaryText('Draft catalog loaded', 'zh')).toBe('读到了问卷');
  expect(toolLabel({ name: 'survey_set_completion_code' }, 'zh')).toBe('设置完成码');
  expect(toolLabel({ name: 'survey_set_completion_code' }, 'en')).toBe('Set the completion code');
  expect(toolSummaryText('Completion code set to HX2026', 'zh')).toBe('完成码已设为 HX2026');
  expect(toolSummaryText('Fixed completion code removed', 'zh')).toBe('已取消固定完成码');
  expect(toolSummaryText('The completion code already was HX-1', 'zh')).toBe('完成码本来就是 HX-1');
  expect(toolSummaryText('The study had no fixed completion code', 'zh')).toBe('本来就没有固定完成码');
  expect(toolSummaryText('Completion codes turned off', 'zh')).toBe('已关闭完成码');
  expect(toolSummaryText('Random completion codes turned on', 'zh')).toBe('已开启完成码，每人一个随机码');
  expect(toolSummaryText('Fixed completion code removed; random codes stay on', 'zh')).toBe('已取消固定完成码，仍然每人一个随机码');
  expect(toolSummaryText('Completion code set to HX2026', 'en')).toBe('Completion code set to HX2026');
  expect(toolSummaryText('Question q3 loaded', 'zh')).toBe('看了题目 q3');
  expect(toolSummaryText('Draft catalog loaded', 'en')).toBe('Draft catalog loaded');
});

test('the answer being written is shown after what was already said', () => {
  const live = { phase: 'replying', text: '页面写好了，一共' };
  expect(replyWithLive({ content: '', metadata: { live } }, true)).toBe('页面写好了，一共');
  expect(replyWithLive({ content: '好的，我来写。', metadata: { live } }, true)).toBe('好的，我来写。\n\n页面写好了，一共');
  expect(replyWithLive({ content: '页面写好了，一共', metadata: { live } }, true)).toBe('页面写好了，一共');
  expect(replyWithLive({ content: '好的', metadata: { live } }, false)).toBe('好的');
  expect(replyWithLive({ content: '好的', metadata: { live: { phase: 'thinking', text: 'x' } } }, true)).toBe('好的');
});

test('the wait for a first version is told as four stages that only move forward', () => {
  // As a real run goes (events of 2026-12-17): queued, thinking, the write tool, its rounds, the reply, the check of what was saved.
  const run = [
    ['Queued…', null, 0],
    ['Thinking…', { phase: 'thinking', text: '用户想要…' }, 0],
    ['Thinking…', { phase: 'calling', chars: 300 }, 0],
    ['Using sp_scheme_write_page…', null, 1],
    ['Using sp_scheme_write_page…', { phase: 'writing', why: 'write', round: 0, chars: 7350 }, 1],
    ['Using sp_scheme_write_page…', { phase: 'writing', why: 'image-facts', round: 1, chars: 12 }, 2],
    ['Using sp_scheme_write_page…', { phase: 'writing', why: 'repair', round: 2, chars: 900, problems: 1 }, 2],
    ['Thinking…', { phase: 'thinking', text: '' }, 3],
    ['Writing the reply…', { phase: 'replying' }, 3],
    ['Verifying saved draft…', null, 3],
  ];
  let stage = 0;
  run.forEach(([status, live, expected]) => {
    stage = firstRunStage(status, live, stage);
    expect([status, stage]).toEqual([status, expected]);
  });
  // Reading the draft first is still the first stage; a classic study's write tool is the second.
  expect(firstRunStage('Using survey_get_draft…', null, 0)).toBe(0);
  expect(firstRunStage('Using survey_apply_operations…', null, 0)).toBe(1);
  // A late progress line of an earlier stage never moves the list back.
  expect(firstRunStage('Using sp_scheme_write_page…', { phase: 'writing', why: 'write' }, 2)).toBe(2);
  expect(firstRunStage('', null, 0)).toBe(0);
});

test('Classic mode\'s steps are told in the researcher\'s words too', () => {
  // The lines the step list showed raw on production (2026-12-18).
  expect(toolSummaryText('Loaded overview capabilities', 'zh')).toBe('看过了');
  expect(toolSummaryText('Loaded questions capabilities', 'zh')).toBe('看过了');
  expect(toolSummaryText('Already loaded questions contract for this schema version', 'zh')).toBe('之前看过了');
  expect(toolSummaryText('Candidate is valid', 'zh')).toBe('检查通过');
  expect(toolSummaryText('Applied 3 operation(s) and saved', 'zh')).toBe('已保存（3 处改动）');
  const broken = 'Write arguments were not valid JSON. Do not save a guessed survey.';
  expect(toolSummaryText(broken, 'zh')).toBe('这一步写出的内容不完整，没有保存');
  expect(toolSummaryText(broken, 'en')).toBe('What the AI wrote in this step was incomplete, so nothing was saved');
  expect(toolSummaryText('Applied 3 operation(s) and saved', 'en')).toBe('Applied 3 operation(s) and saved');
});

test('removing a saved analysis is named and reported in the researcher\'s words', () => {
  expect(toolLabel({ name: 'survey_remove_analysis' }, 'zh')).toBe('删除已保存的分析');
  expect(toolLabel({ name: 'survey_remove_analysis' }, 'en')).toBe('Remove a saved analysis');
  expect(toolSummaryText('Saved analyses listed', 'zh')).toBe('看过了结果页上已保存的分析');
  expect(toolSummaryText('Analysis of street_task removed', 'zh')).toBe('street_task 的分析已从结果页删除');
  expect(toolSummaryText('gender: no saved analysis', 'zh')).toBe('gender 没有已保存的分析，没有改动');
  expect(toolSummaryText('Analysis panel removed (2 questions)', 'zh')).toBe('分析面板已从结果页删除（2 道题）');
  expect(toolSummaryText('Analysis panel removed (1 question)', 'zh')).toBe('分析面板已从结果页删除（1 道题）');
  expect(toolSummaryText('No saved panel of these questions', 'zh')).toBe('没有找到这几道题的面板，没有改动');
  expect(toolSummaryText('Analysis of street_task removed', 'en')).toBe('Analysis of street_task removed');
});

test('the two Results tools are named and reported in the researcher\'s words', () => {
  expect(toolLabel({ name: 'survey_generate_question_analysis' }, 'zh')).toBe('为一道题生成分析');
  expect(toolLabel({ name: 'survey_add_analysis_panel' }, 'en')).toBe('Add an analysis panel');
  expect(toolSummaryText('Analysis of street_task saved', 'zh')).toBe('street_task 的分析已保存到结果页');
  expect(toolSummaryText('street_task: an analysis already exists', 'zh')).toBe('street_task 已经有分析，没有改动');
  expect(toolSummaryText('comfort: the platform analyses this question by itself', 'zh')).toBe('comfort 这类题平台自己会分析，不需要生成');
  expect(toolSummaryText('Analysis panel saved (2 questions)', 'zh')).toBe('分析面板已保存到结果页（2 道题）');
  expect(toolSummaryText('Analysis panel saved (1 question)', 'zh')).toBe('分析面板已保存到结果页（1 道题）');
  expect(toolSummaryText('12 panels are already saved', 'zh')).toBe('已经存了 12 个面板，满了');
  expect(toolSummaryText('Analysis panel saved (2 questions)', 'en')).toBe('Analysis panel saved (2 questions)');
});

test('publishing and settings steps read in the researcher\'s words', () => {
  expect(toolLabel({ name: 'survey_publish' }, 'zh')).toBe('发布问卷');
  expect(toolLabel({ name: 'survey_publish' }, 'en')).toBe('Publish the study');
  expect(toolLabel({ name: 'survey_update_settings' }, 'zh')).toBe('修改研究设置');
  expect(toolSummaryText('Published as version 3', 'zh')).toBe('已发布（第 3 版）');
  expect(toolSummaryText('Published as version 3', 'en')).toBe('Published as version 3');
  expect(toolSummaryText('Not published: no images uploaded yet', 'zh')).toBe('没有发布：还没有上传图片');
  expect(toolSummaryText('Not published: an image folder the page reads is missing', 'zh')).toBe('没有发布：页面要用的图片文件夹还没有');
  expect(toolSummaryText('Not published: the change before it was not saved', 'zh')).toBe('没有发布：前面的修改没有保存成功');
  expect(toolSummaryText('Name set to "夜间街景"; Response limit set to 200', 'zh')).toBe('名称改为“夜间街景”；答卷上限设为 200');
  expect(toolSummaryText('Description changed; Response limit removed', 'zh')).toBe('说明已修改；已取消答卷上限');
  expect(toolSummaryText('The settings already were as asked', 'zh')).toBe('设置本来就是这样，没有改动');
  expect(localizeLoadingStatus('Resuming approved action…', { aiSidebarStatusResuming: '继续…' })).toBe('继续…');
});

test('recruitment and the short link are named and reported in the researcher\'s words', () => {
  expect(toolLabel({ name: 'survey_set_recruitment' }, 'zh')).toBe('设置招募平台');
  expect(toolLabel({ name: 'survey_set_recruitment' }, 'en')).toBe('Set the recruitment platform');
  expect(toolLabel({ name: 'survey_set_short_link' }, 'zh')).toBe('设置短链接');
  expect(toolLabel({ name: 'survey_set_short_link' }, 'en')).toBe('Set the short link');
  expect(toolSummaryText('Recruitment set to Prolific', 'zh')).toBe('招募平台已设为 Prolific');
  expect(toolSummaryText('Recruitment set to Prolific, still missing the completion code', 'zh')).toBe('招募平台已设为 Prolific，还缺完成码');
  expect(toolSummaryText('Recruitment set to CloudResearch Connect, still missing the return link', 'zh')).toBe('招募平台已设为 CloudResearch Connect，还缺完成后跳转链接');
  expect(toolSummaryText('Recruitment set to another panel', 'zh')).toBe('招募平台已设为其他平台');
  expect(toolSummaryText('Recruitment set to another panel, still missing the participant ID parameter', 'zh')).toBe('招募平台已设为其他平台，还缺参与者 ID 的参数名');
  expect(toolSummaryText('Recruitment platform switched off', 'zh')).toBe('已关闭招募平台');
  expect(toolSummaryText('The recruitment setting already was as asked', 'zh')).toBe('招募设置本来就是这样，没有改动');
  expect(toolSummaryText('Recruitment setting read', 'zh')).toBe('看过了现在的招募设置');
  expect(toolSummaryText('Short link set: /s/street-safety', 'zh')).toBe('短链接已设置：/s/street-safety');
  expect(toolSummaryText('Short link changed to /s/night-walk', 'zh')).toBe('短链接已改为 /s/night-walk');
  expect(toolSummaryText('Short link /s/old-name removed', 'zh')).toBe('短链接 /s/old-name 已删除');
  expect(toolSummaryText('Not changed: the study already has the short link /s/old-name', 'zh')).toBe('没有改动：已经有短链接 /s/old-name');
  expect(toolSummaryText('Not saved: /s/streets is used by another study', 'zh')).toBe('没有保存：/s/streets 已被别的研究占用');
  expect(toolSummaryText('The short link already was /s/same', 'zh')).toBe('短链接本来就是 /s/same');
  expect(toolSummaryText('Short link set: /s/street-safety', 'en')).toBe('Short link set: /s/street-safety');
});


test('deleting files from the image library is named and reported in the researcher\'s words', () => {
  expect(toolLabel({ name: 'survey_delete_media' }, 'zh')).toBe('删除图片库里的文件');
  expect(toolLabel({ name: 'survey_delete_media' }, 'en')).toBe('Delete files from the image library');
  expect(toolSummaryText('Deleted 12 files from the image library', 'zh')).toBe('已从图片库删除 12 个文件');
  expect(toolSummaryText('Deleted 1 file from the image library', 'zh')).toBe('已从图片库删除 1 个文件');
  expect(toolSummaryText('Nothing deleted: no file matches', 'zh')).toBe('没有删除：没有符合的文件');
  expect(toolSummaryText('Nothing deleted: 1 name is not in the library', 'zh')).toBe('没有删除：有文件名对不上');
  expect(toolSummaryText('Nothing deleted: not in the library: salou_06.jpg', 'zh')).toBe('没有删除：图片库里没有 salou_06.jpg');
  expect(toolSummaryText('Nothing deleted: not in the library: a.jpg, b.jpg, c.jpg and 2 more', 'zh')).toBe('没有删除：图片库里没有 a.jpg, b.jpg, c.jpg 等文件');
  expect(toolSummaryText('Nothing deleted: not in the library: a.jpg; 1 name is in more than one folder', 'zh')).toBe('没有删除：有文件名对不上');
  expect(toolSummaryText('Nothing deleted: the library changed after the researcher confirmed', 'zh')).toBe('没有删除：确认之后图片库变了');
  expect(toolSummaryText('Nothing deleted: the researcher has not confirmed', 'zh')).toBe('没有删除：还没有确认');
  expect(toolSummaryText('Deleted 12 files from the image library', 'en')).toBe('Deleted 12 files from the image library');
});

test('restoring an earlier version is named and reported in the researcher\'s words', () => {
  expect(toolLabel({ name: 'survey_restore_version' }, 'zh')).toBe('恢复以前的版本');
  expect(toolLabel({ name: 'survey_restore_version' }, 'en')).toBe('Go back to an earlier version');
  expect(toolSummaryText('Restored version 2; it is published as version 4', 'zh')).toBe('已恢复第 2 版，现在是第 4 版');
  expect(toolSummaryText('3 published version(s)', 'zh')).toBe('共 3 个已发布的版本');
  expect(toolSummaryText('Nothing published yet', 'zh')).toBe('还没有发布过');
  expect(toolSummaryText('Nothing restored: nothing was published yet', 'zh')).toBe('没有恢复：还没有发布过');
  expect(toolSummaryText('Nothing restored: there is no version 9', 'zh')).toBe('没有恢复：没有第 9 版');
  expect(toolSummaryText('Nothing restored: version 1 is too old to restore', 'zh')).toBe('没有恢复：第 1 版太旧');
  expect(toolSummaryText('Nothing restored: version 3 is what participants get now', 'zh')).toBe('没有恢复：参与者现在用的就是第 3 版');
  expect(toolSummaryText('Nothing restored: the researcher has not confirmed', 'zh')).toBe('没有恢复：还没有确认');
  expect(toolSummaryText('Nothing restored: the study changed after the confirm', 'zh')).toBe('没有恢复：确认之后研究又改过');
  expect(toolSummaryText('Nothing restored: the study changed just now', 'zh')).toBe('没有恢复：确认之后研究又改过');
  expect(toolSummaryText('Restored version 2; it is published as version 4', 'en')).toBe('Restored version 2; it is published as version 4');
  expect(localizeLoadingStatus('Using survey_restore_version…', { aiSidebarStatusUsingTool: '正在调用 {tool}…' })).toBe('正在查看历史版本…');
});

test('tidying the image library is named and reported in the researcher\'s words', () => {
  expect(toolLabel({ name: 'survey_organize_media' }, 'zh')).toBe('整理图片库');
  expect(toolLabel({ name: 'survey_organize_media' }, 'en')).toBe('Tidy the image library');
  expect(toolSummaryText('Folder "night" added', 'zh')).toBe('已新建文件夹 night');
  expect(toolSummaryText('Folder "night" already exists', 'zh')).toBe('文件夹 night 本来就有');
  expect(toolSummaryText('Folder "old" removed', 'zh')).toBe('已删除空文件夹 old');
  expect(toolSummaryText('There is no folder "nope"', 'zh')).toBe('没有叫 nope 的文件夹');
  expect(toolSummaryText('Not removed: folder "night" still holds 12 files', 'zh')).toBe('没有删除：文件夹 night 里还有 12 个文件');
  expect(toolSummaryText('Not removed: folder "night" still holds 1 file', 'zh')).toBe('没有删除：文件夹 night 里还有 1 个文件');
  expect(toolSummaryText('Moved 12 files to folder "night"', 'zh')).toBe('已把 12 个文件移到文件夹 night');
  expect(toolSummaryText('Moved 1 file out of folders', 'zh')).toBe('已把 1 个文件移出文件夹');
  expect(toolSummaryText('Nothing moved: no file matches', 'zh')).toBe('没有移动：没有符合的文件');
  expect(toolSummaryText('Nothing moved: 2 names are not in the library', 'zh')).toBe('没有移动：有文件名对不上');
  expect(toolSummaryText('Nothing moved: not in the library: x.jpg', 'zh')).toBe('没有移动：图片库里没有 x.jpg');
  expect(toolSummaryText('Nothing to move: the files already are in folder "night"', 'zh')).toBe('文件本来就在那里，没有改动');
  expect(toolSummaryText('Image library read', 'zh')).toBe('看过了图片库');
  expect(toolSummaryText('Moved 12 files to folder "night"', 'en')).toBe('Moved 12 files to folder "night"');
});

test('a copy of the study made by the AI: its label, its lines and its waiting line read plainly', () => {
  expect(toolLabel({ name: 'survey_copy_study' }, 'zh')).toBe('复制这个研究');
  expect(toolLabel({ name: 'survey_copy_study' }, 'en')).toBe('Copy this study');
  expect(toolSummaryText('Copied the study as "夜间散步（副本）"', 'zh')).toBe('已复制为新研究「夜间散步（副本）」');
  expect(toolSummaryText('Copied the study as "夜间散步（副本）" (without the images)', 'zh')).toBe('已复制为新研究「夜间散步（副本）」（不带图片）');
  expect(toolSummaryText('No copy made: only the owner can copy this study', 'zh')).toBe('没有复制：只有研究的所有者可以复制');
  expect(toolSummaryText('No copy made: 812 image files are more than one copy can carry', 'zh')).toBe('没有复制：图片有 812 个，一次带不了这么多');
  expect(toolSummaryText('No copy made: the image files could not all be copied', 'zh')).toBe('没有复制：图片没能全部复制');
  expect(toolSummaryText('Copied the study as "Night walk (copy)"', 'en')).toBe('Copied the study as "Night walk (copy)"');
  expect(localizeLoadingStatus('Using survey_copy_study…', { aiSidebarStatusUsingTool: '正在调用 {tool}…' })).toBe('正在复制研究…');
});

test('the data download offered by the AI: its label, its lines and its waiting line read plainly', () => {
  expect(toolLabel({ name: 'survey_download_data' }, 'zh')).toBe('下载数据');
  expect(toolLabel({ name: 'survey_download_data' }, 'en')).toBe('Download the data');
  expect(toolSummaryText('The data download is ready: 12 response(s)', 'zh')).toBe('数据可以下载了：12 份回答');
  expect(toolSummaryText('The data download is ready', 'zh')).toBe('数据可以下载了');
  expect(toolSummaryText('Nothing to download yet: no responses', 'zh')).toBe('还没有可下载的数据：还没有回答');
  expect(toolSummaryText('The data download is ready: 12 response(s)', 'en')).toBe('The data download is ready: 12 response(s)');
  expect(localizeLoadingStatus('Using survey_download_data…', { aiSidebarStatusUsingTool: '正在调用 {tool}…' })).toBe('正在准备数据…');
});
