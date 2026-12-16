import test from 'node:test';
import assert from 'node:assert/strict';
import { claimsPageChange, reportsPageProblem, unchangedPageNote } from './pageChangeClaims.mjs';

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
