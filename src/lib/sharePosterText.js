/** A survey title or description as one line of plain text: {default, zh, …} objects and HTML allowed. */
export function plainSurveyText(value) {
  let text = value;
  if (text && typeof text === 'object') {
    text = text.default ?? text.en ?? Object.values(text).find((v) => typeof v === 'string') ?? '';
  }
  if (typeof text !== 'string') return '';
  return text.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim();
}
