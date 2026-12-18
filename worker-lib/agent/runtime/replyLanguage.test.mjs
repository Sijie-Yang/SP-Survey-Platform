import assert from 'node:assert/strict';
import test from 'node:test';
import { replyLanguageNote, writtenInEnglish } from './replyLanguage.mjs';

test('an English message is told apart from Chinese, mixed and too-short ones', () => {
  // The two messages that were answered in Chinese on production (2026-12-18).
  assert.equal(writtenInEnglish('Will every participant see the 10 photos in a different random order? And will Results show the average score of each photo?'), true);
  assert.equal(writtenInEnglish('Yes please, make it one question with 10 photos.'), true);
  // A quoted title in another language does not make the message Chinese.
  assert.equal(writtenInEnglish('Please change the title “街景安全感调查” to "Street safety survey"'), true);
  assert.equal(writtenInEnglish('把年龄题改成下拉选择'), false);
  assert.equal(writtenInEnglish('把 Next 按钮改成 Continue，and make it blue please'), false);
  assert.equal(writtenInEnglish('ok'), false);
  assert.equal(writtenInEnglish('safety_rating_01 safety_rating_02 imagerating trialCount'), false);
  assert.equal(writtenInEnglish('Peux-tu ajouter une question sur le genre ?'), false);
  assert.equal(writtenInEnglish(''), false);
});

test('the note is added for an English message unless the interface is Chinese', () => {
  const english = 'How do I make the photos come in a random order?';
  assert.match(replyLanguageNote(english, 'en'), /write your reply in English/);
  assert.match(replyLanguageNote(english, ''), /What participants read stays in the survey's language/);
  // Chinese interface: an English text may be a pasted questionnaire.
  assert.equal(replyLanguageNote(english, 'zh'), '');
  assert.equal(replyLanguageNote('把年龄题改成下拉选择', 'en'), '');
});
