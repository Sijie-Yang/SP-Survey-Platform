import { DOC_GROUPS, DOC_REDIRECTS, DOC_TOPICS, docTopic } from './docsTopics';
import { DOC_SCENES, PAPER_TEMPLATE_DOCS, eraOf, paperTemplateDoc } from './paperTemplateDocs';
import { SCENE_NOTES, sceneDocId, sceneFromDocId } from './sceneNotes';
import { builtinWikiSource, wikiDocuments } from '../lib/wikiSource';

test('every page belongs to a listed group and has both languages', () => {
  const groups = DOC_GROUPS.map(g => g.id);
  expect(new Set(DOC_TOPICS.map(t => t.id)).size).toBe(DOC_TOPICS.length);
  for (const topic of DOC_TOPICS) {
    expect(groups).toContain(topic.group);
    expect(topic.title.en && topic.title.zh && topic.summary.en && topic.summary.zh).toBeTruthy();
    for (const section of topic.sections) for (const text of [section.title, ...section.paragraphs]) expect(text.en && text.zh).toBeTruthy();
  }
});
test('merged pages keep every old address and each old section id', () => {
  for (const [from, to] of Object.entries(DOC_REDIRECTS)) {
    const [page, section] = to.split('#');
    expect(docTopic(from)).toBeNull();
    expect(docTopic(page).sections.map(s => s.id)).toContain(section);
  }
  const ids = docTopic('study-design').sections.map(s => s.id);
  expect(new Set(ids).size).toBe(ids.length);
});
test('related links and stage links lead to pages that exist', () => {
  const known = id => docTopic(id) || paperTemplateDoc(id) || id === 'paper-templates';
  for (const topic of DOC_TOPICS) {
    for (const id of topic.related) expect([topic.id, id, !!known(id)]).toEqual([topic.id, id, true]);
    for (const section of topic.sections) for (const link of section.links || []) {
      if (link.to.startsWith('/docs/')) expect([link.to, !!known(link.to.slice(6))]).toEqual([link.to, true]);
      else expect(link.to).toMatch(/^\/(templates\?preview=\d{4}-[a-z0-9-]+|studio|templates)$/);
    }
  }
});
test('every scene has a page that covers each stage its studies fall in', () => {
  for (const scene of DOC_SCENES) {
    const notes = SCENE_NOTES[scene];
    expect(sceneFromDocId(sceneDocId(scene))).toBe(scene);
    for (const text of [notes.lead, notes.takeaway]) { expect(text.en).toBeTruthy(); expect(text.zh).toMatch(/[\u4e00-\u9fff]/); }
    const stages = [...new Set(PAPER_TEMPLATE_DOCS.filter(d => d.scene === scene).map(d => eraOf(d.year).id))];
    expect(Object.keys(notes.eras).sort()).toEqual(stages.sort());
  }
  expect(sceneFromDocId('scene-moon')).toBeNull();
});
test('each paper case has one of the six scenes', () => {
  for (const doc of PAPER_TEMPLATE_DOCS) expect(DOC_SCENES).toContain(doc.scene);
});
test('the tag page is drawn by its own component and is not an editable text page', () => {
  expect(docTopic('tags').custom).toBe('tags');
  expect(wikiDocuments('en').map(d => d.key)).not.toContain('tags');
  expect(builtinWikiSource('research-timeline', 'zh').body).toContain('](/templates?preview=1876-fechner-golden)');
});
