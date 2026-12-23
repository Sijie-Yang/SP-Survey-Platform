import test from 'node:test';
import assert from 'node:assert/strict';
import { claimsPageChange, reportsPageProblem, savedPageNote, unchangedPageNote } from './pageChangeClaims.mjs';

test('a reply that says the page changed is noticed', () => {
  assert.equal(claimsPageChange('The range for Safety, Liveliness, and Walkability is now correctly set to 1–7.'), true);
  assert.equal(claimsPageChange("I've updated the page to a light theme."), true);
  assert.equal(claimsPageChange('三个量表已经改成 1–7 分了。'), true);
  assert.equal(claimsPageChange('改好了。'), true);
});

test('answers to questions are not taken as claims', () => {
  assert.equal(claimsPageChange('The page shows 12 photos, one at a time, and asks three questions about each.'), false);
  assert.equal(claimsPageChange('每位参与者看 12 张图。'), false);
});

test('pasted errors and "it does not work" are problem reports', () => {
  assert.equal(reportsPageProblem('scene_lively trial 0: Expected a number from 1 to 5'), true);
  assert.equal(reportsPageProblem('选 6 和 7 之后点 Next 无法继续'), true);
  assert.equal(reportsPageProblem('The Next button does not work on the last photo'), true);
  assert.equal(reportsPageProblem('How many photos does each participant see?'), false);
});

test('the note follows the reply language', () => {
  assert.match(unchangedPageNote('The range is now set to 1–7.'), /nothing was saved/);
  assert.match(unchangedPageNote('已经改好了'), /没有保存/);
});

test('after the page writer handed the page back as it was, the note says so', () => {
  assert.match(unchangedPageNote('已修复，现在可以继续了。', { writerReturnedSame: true }), /和之前完全一样，没有任何改动/);
  assert.match(unchangedPageNote('Fixed: the button now goes on.', { writerReturnedSame: true }), /exactly the same as before/);
});

test('savedPageNote: a reply that does not say the page was changed, after it was saved, gets the platform line with the writer\'s note', () => {
  const saved = { created: false, afterReminder: true, note: '排序题改成只排前 3 项，其余不记名次。' };
  // Production 2026-12-23: the fix was saved, the last words were about the image library.
  const note = savedPageNote('目前图片库是空的，没有可以整理的文件。请问您想移动哪些文件？', saved, { message: '平台像参与者一样把页面走了一遍。' });
  assert.match(note, /^（平台核对：这次已经修改页面并保存。页面编写记录：排序题改成只排前 3 项/);
  assert.ok(!note.includes('\n'));
  // The reply already says so: nothing is added.
  assert.equal(savedPageNote('已经把排序题改好了，现在只需要排前 3 项。', saved, { message: '修一下' }), '');
  assert.equal(savedPageNote('I have fixed the ranking screen.', saved, { message: 'fix it' }), '');
  // No page saved in this run: nothing is added.
  assert.equal(savedPageNote('目前图片库是空的。', null, { message: '看看' }), '');
});

test('savedPageNote: English, a first page, and no writer note', () => {
  assert.equal(
    savedPageNote('Which files should I move?', { created: true, afterReminder: true, note: '' }, { message: 'A street survey' }),
    '(Platform check: the page was written and saved in this reply.)',
  );
  assert.equal(
    savedPageNote('Which files should I move?', { created: false, afterReminder: true, note: 'Consent now leads to the screening question.' }, { message: 'It is stuck' }),
    '(Platform check: the page was changed and saved in this reply. The page writer\'s note: Consent now leads to the screening question.)',
  );
});

test('savedPageNote: no reminder after the save, no line (real replies from production, 2026-12-23)', () => {
  const saved = { created: true, note: '写好了页面。' };
  for (const reply of [
    '页面已经建好了：一个中文单页调查，先欢迎与同意，然后 5 组“哪条街看起来更安全”和 5 组“哪条街更漂亮”。',
    '页面已经做好并保存了：欢迎说明 → 任务一「哪一条街看起来更安全？」5 组 → 任务二「哪一条街更漂亮？」5 组 → 提交结束。',
    '明白，我把“增加音频数据”理解为：让参与者对每一组图片说出自己的答案。页面现在会在每一组图片之后加一步口语回答。',
  ]) {
    assert.equal(savedPageNote(reply, saved, { message: '做一个单页调查' }), '');
    assert.notEqual(savedPageNote(reply, { ...saved, afterReminder: true }, { message: '做一个单页调查' }), '');
  }
});
