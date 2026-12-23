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
