// Found by the end-to-end run of 2026-12-23 (complex studies through Studio with a real model).
import test from 'node:test';
import assert from 'node:assert/strict';
import { notDoneReminder, UNDONE_NOTE } from './designerChat.mjs';
import { classifyUserIntent } from './taskIntent.mjs';

test('a first page that reads images "from the plazas folder" gets no image-library reminder', () => {
  const intent = classifyUserIntent('[测试 测完即删] Best-worst 实验：从 plazas 文件夹 12 张广场照片里，每轮给 4 张，选最吸引人和最不吸引人的各一张。', 'spscheme');
  assert.equal(intent.mediaLibrary, true);
  const first = notDoneReminder({ intent, hasStudyTools: true, firstPage: true });
  assert.equal(first, null);
  const later = notDoneReminder({ intent, hasStudyTools: true, firstPage: false });
  assert.equal(typeof later, 'function');
  assert.ok(later('done', { succeeded: [] }));
});

test('the undo note says the change was taken back on purpose', () => {
  assert.match(UNDONE_NOTE, /Undo last AI change/);
  assert.match(UNDONE_NOTE, /not because it failed/);
});

test('a setting named next to a page change: after the page is written the model is not sent back, the platform says it', async () => {
  const { settingLeftNote } = await import('./designerChat.mjs');
  const { classifyUserIntent } = await import('./taskIntent.mjs');
  const { SETTINGS_NOT_DONE_NOTE } = await import('../studyActions.mjs');
  const message = '请直接修改当前问卷草稿。\n将问卷名称统一修改为：\n《我的上下学路》\n首页主标题修改为“我的上下学路”。';
  const intent = classifyUserIntent(message, 'spscheme');
  assert.equal(intent.projectMeta, true);
  const seen = [];
  const remind = notDoneReminder({ intent, hasStudyTools: true, onSettingLeft: (left) => seen.push(left) });
  // Nothing done yet: the reminder as before.
  assert.equal(remind('ok', { succeeded: [] }), SETTINGS_NOT_DONE_NOTE);
  assert.deepEqual(seen, [false]);
  // The page was written: no reminder, and the platform is told to add its line.
  assert.equal(remind('页面已改好', { succeeded: ['sp_scheme_write_page'] }), '');
  assert.deepEqual(seen.slice(-2), [false, true]);
  // The setting was changed too: nothing to add.
  assert.equal(remind('都改好了', { succeeded: ['sp_scheme_write_page', 'survey_update_settings'] }), '');
  assert.equal(seen[seen.length - 1], false);
  assert.match(settingLeftNote(message), /名称、备注和答卷上限没有改动/);
  assert.match(settingLeftNote('Rename the study'), /were not changed/);
});
