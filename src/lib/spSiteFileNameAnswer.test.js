import { buildSiteQuestions, validateSiteAnswer } from './spSite';

// A page that draws the platform's pictures often answers with the file it showed
// (question.media[i].name or its URL) instead of the choice value image_N.
const files = ['park_a.jpg', 'park_b.jpg', 'park_c.jpg', 'park_d.jpg'];
const config = {
  pages: [{ name: 'p', elements: [
    {
      type: 'imageranking', name: 'top3', maxSelectedChoices: 3,
      choices: files.map((f, i) => ({ value: `image_${i}`, imageLink: `https://media.example/proj/images/${f}`, imageName: f })),
    },
    {
      type: 'imagepicker', name: 'one',
      choices: files.map((f, i) => ({ value: `image_${i}`, imageLink: `https://media.example/proj/images/${f}`, imageName: f })),
    },
  ] }],
};

describe('answers naming the drawn file', () => {
  const [top3, one] = buildSiteQuestions(config);

  test('choices carry the file name the page sees in question.media', () => {
    expect(top3.choices.map((c) => c.name)).toEqual(files);
    expect(top3.media.map((m) => m.name)).toEqual(files);
  });

  test('a ranking of file names is stored as choice values', () => {
    expect(validateSiteAnswer(top3, ['park_c.jpg', 'park_a.jpg', 'park_d.jpg']))
      .toEqual({ ok: true, value: ['image_2', 'image_0', 'image_3'] });
  });

  test('media items work too; choice values still work; URLs stay refused', () => {
    expect(validateSiteAnswer(top3, [top3.media[1], 'park_a.jpg', 'image_3']))
      .toEqual({ ok: true, value: ['image_1', 'image_0', 'image_3'] });
    expect(validateSiteAnswer(top3, ['https://media.example/proj/images/park_a.jpg', 'image_1', 'image_3']).ok).toBe(false);
    expect(validateSiteAnswer(one, 'park_b.jpg')).toEqual({ ok: true, value: 'image_1' });
  });

  test('a file that was not drawn is still refused', () => {
    expect(validateSiteAnswer(top3, ['park_x.jpg', 'park_a.jpg', 'park_b.jpg']).ok).toBe(false);
    expect(validateSiteAnswer(top3, ['park_a.jpg', 'image_0', 'park_b.jpg']).ok).toBe(false);
  });

  test('a name carried by two drawn files is refused, not guessed', () => {
    const [twice] = buildSiteQuestions({ pages: [{ name: 'p', elements: [{
      type: 'imagepicker', name: 'one',
      choices: [
        { value: 'image_0', imageLink: 'https://media.example/proj/a/view.jpg', imageName: 'view.jpg' },
        { value: 'image_1', imageLink: 'https://media.example/proj/b/view.jpg', imageName: 'view.jpg' },
      ],
    }] }] });
    expect(validateSiteAnswer(twice, 'view.jpg').ok).toBe(false);
    expect(validateSiteAnswer(twice, 'image_1')).toEqual({ ok: true, value: 'image_1' });
  });
});
