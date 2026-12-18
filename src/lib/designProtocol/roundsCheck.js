/**
 * Two ways a survey can go wrong when the same question is asked about several images, one image at a
 * time ("rate 10 street photos"). Both were written by the built-in AI on production (2026-12-18):
 *
 *  - N copies of the question (safety_rating_01 … _10): Results sees N unrelated questions, each mixing
 *    whatever image a participant happened to draw, so there is no figure per image.
 *  - one question with imageCount N: N images on screen above ONE answer.
 *
 * The platform's way is one question with trialCount N (imageCount stays as it is): N rounds, a newly
 * drawn image and an answer in each. These are warnings, never errors: several images above one answer
 * can be meant ("look at these four views of the street, then rate the street").
 *
 * Pure, shared by the editor's check (src/lib/designProtocol/validate.js) and the Worker's
 * (worker-lib/designProtocol.mjs).
 */

/** One answer per screen, the images are only what is looked at. */
const ONE_ANSWER = /^(image|media)(rating|boolean|checkbox|matrix|slidergroup|pointallocation)$/;
/** Types that can be asked in rounds. */
const ROUNDS = /^(image|media)(rating|boolean|checkbox|matrix|slidergroup|pointallocation|picker|ranking|annotation)$/;

export const ROUNDS_RULE = 'The same question about N images, one image at a time (rate 10 photos): ONE question with trialCount N, imageCount as for a single round (1 for a rating). Each round draws new images and has its own answer, and Results reports per image. Not N copies of the question (Results sees N unrelated questions) and not imageCount N (N images above a single answer).';

const rounds = (element) => Math.max(1, Math.floor(Number(element?.trialCount) || 1));
const shown = (element) => Math.max(1, Math.floor(Number(element?.imageCount) || 1));

/** What is the same in copies of one question: everything but its name and the numbers in its texts. */
function sameAs(element) {
  const numberless = (text) => String(text == null ? '' : typeof text === 'object' ? JSON.stringify(text) : text)
    .replace(/第\s*[一二三四五六七八九十百\d]+/g, '第')
    .replace(/\d+/g, '');
  const { name, title, description, ...rest } = element;
  return JSON.stringify([numberless(title), numberless(description), rest]);
}

/** Warnings ({ path, message, code }) for a survey draft; [] when there is nothing to say. */
export function roundsWarnings(surveyConfig) {
  const out = [];
  // A survey that is one page of its own (SP-Scheme) lays out its images itself: nothing to say here.
  if (surveyConfig?.spSite && typeof surveyConfig.spSite === 'object' && surveyConfig.spSite.html) return out;
  (Array.isArray(surveyConfig?.pages) ? surveyConfig.pages : []).forEach((page, pageIndex) => {
    const elements = Array.isArray(page?.elements) ? page.elements : [];
    const pathOf = (index) => `surveyConfig.pages[${pageIndex}].elements[${index}]`;
    elements.forEach((element, index) => {
      if (!element || typeof element !== 'object' || !ONE_ANSWER.test(String(element.type || ''))) return;
      const n = shown(element);
      // A whole set or one file per category is drawn on purpose; several media slots are one stimulus.
      const grouped = ['set', 'group', 'category'].includes(element.mediaAssignmentMode) || (Array.isArray(element.mediaSlots) && element.mediaSlots.length > 0);
      if (n < 3 || grouped) return;
      out.push({
        path: `${pathOf(index)}.imageCount`,
        code: 'ROUNDS_ONE_ANSWER',
        message: `"${element.name || element.type}": imageCount ${n} puts ${n} images on screen above ONE answer, so participants answer once for all of them. For an answer per image set imageCount 1 and trialCount ${n * rounds(element)} (the question is then asked once per image).`,
      });
    });
    let start = 0;
    while (start < elements.length) {
      const first = elements[start];
      let end = start + 1;
      if (first && typeof first === 'object' && ROUNDS.test(String(first.type || '')) && rounds(first) === 1) {
        const signature = sameAs(first);
        while (end < elements.length && elements[end] && typeof elements[end] === 'object' && sameAs(elements[end]) === signature) end += 1;
      }
      const copies = end - start;
      if (copies >= 3) {
        out.push({
          path: pathOf(start),
          code: 'ROUNDS_COPIES',
          message: `"${first.name}" to "${elements[end - 1].name}" are ${copies} copies of one question. Results treats them as ${copies} separate questions and cannot report per image. Use ONE question with trialCount ${copies} (imageCount stays ${shown(first)}): it is asked ${copies} times, each time with newly drawn images.`,
        });
      }
      start = end;
    }
  });
  return out;
}

/**
 * The same warnings in the editor's own words (its fields are called "Number of trials / 作答轮数" and
 * "Number of stimuli / 素材数量"); the checks themselves are written for the API and the AI. '' when the
 * message is not one of these.
 */
export function roundsWarningPlain(message, zh = false) {
  const text = String(message || '');
  let m = text.match(/^"(.+)": imageCount (\d+) puts \d+ images on screen above ONE answer.*trialCount (\d+)/);
  if (m) {
    return zh
      ? `“${m[1]}”会把 ${m[2]} 张图放在同一屏、共用一个回答，参与者只答一次。想让每张图各答一次，可以把“素材数量”设为 1、“作答轮数”设为 ${m[3]}。`
      : `"${m[1]}" shows ${m[2]} images on one screen above a single answer, so participants answer once for all of them. For an answer per image, set "Number of stimuli" to 1 and "Number of trials" to ${m[3]}.`;
  }
  m = text.match(/^"(.+)" to "(.+)" are (\d+) copies of one question\./);
  if (m) {
    return zh
      ? `“${m[1]}”到“${m[2]}”是同一道题的 ${m[3]} 份拷贝，结果页会把它们当成 ${m[3]} 道不同的题，没法按图片汇总。可以只留一道题，把“作答轮数”设为 ${m[3]}：它会连问 ${m[3]} 次，每次换新抽的图片。`
      : `"${m[1]}" to "${m[2]}" are ${m[3]} copies of one question, and Results treats them as ${m[3]} separate questions with no figure per image. You can keep one question and set its "Number of trials" to ${m[3]}: it is asked ${m[3]} times, each time with newly drawn images.`;
  }
  return '';
}
