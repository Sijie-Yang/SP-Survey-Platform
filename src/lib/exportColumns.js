/**
 * Column names of responses_wide.csv when a question carries the name of one
 * of the platform's own columns (a page that asks participants to type a
 * "completion_code", a question called "created_at").
 *
 * Both used to be written under one name: the header appeared twice and the
 * platform's value was overwritten by the answer in every row. The platform's
 * column keeps its name and its value; the question's answer goes to
 * "<name>__answer".
 */
export function answerColumnNamer(platformColumns) {
  const taken = new Set(platformColumns || []);
  return (name) => (taken.has(name) ? `${name}__answer` : name);
}
