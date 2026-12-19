import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MEDIA_DELETE_TOOL,
  deleteMedia,
  deletionPreview,
  filesNamedInSurvey,
  fingerprintOf,
} from '../mediaDelete.mjs';
import { MEDIA_ORGANIZE_TOOL } from '../mediaOrganize.mjs';
import { createDesignerTools } from './designerTools.mjs';
import { createToolRegistry } from './tools.mjs';
import { redactSecrets } from './events.mjs';
import { applyAssistantModeToTools, getAssistantModePolicy } from './modes.mjs';
import { DESIGNER_SYSTEM, SP_SCHEME_DESIGNER_SYSTEM, libraryReplyFacts, withoutOwnPlatformCheck, notDoneReminder } from './designerChat.mjs';
import { nameMismatchNote } from '../mediaOrganize.mjs';
import { classifyUserIntent } from './taskIntent.mjs';
import { classifyUserIntent as classifyInBrowser } from '../../../src/hooks/taskIntent.js';
import { PLATFORM_FACTS } from './studyState.mjs';

const PREFIX = 'u1/p1/';
const BASE = 'https://media.sp-survey.org/';
const file = (name, folder = '') => ({
  name,
  key: `${PREFIX}${folder ? `${folder}/` : ''}${name}`,
  url: `${BASE}${PREFIX}${folder ? `${folder}/` : ''}${name}`,
  type: 'image',
  ...(folder ? { folder } : {}),
});
const page = (folders, extra = '') => `<!doctype html><html><body><script type="application/json" id="sp-scheme">${JSON.stringify({ survey: { title: 'S', mediaFolders: folders, pages: [] } })}</script><script>${folders.map((f) => `SPSite.getMedia('${f}');`).join('')}${extra}</script></body></html>`;

function library({ files = [], folders = [], reads = null, pageExtra = '', published = null } = {}) {
  const state = { images: files, saves: [], objects: [] };
  const surveyConfig = { title: 'S', pages: [], ...(reads ? { spSite: { id: 'site_1', html: page(reads, pageExtra), mediaFolders: reads } } : {}) };
  return {
    state,
    io: {
      read: async () => ({
        preloadedImages: JSON.parse(JSON.stringify(state.images)),
        imageDatasetConfig: { mediaFolders: folders, mediaFolderTags: {} },
        prefix: PREFIX,
        surveyConfig,
        publishedVersion: published ? 1 : 0,
        publishedImages: published,
      }),
      save: async (next) => {
        state.saves.push(next);
        if (next.preloadedImages) state.images = next.preloadedImages;
        return { success: true };
      },
      deleteObjects: async (keys) => { state.objects.push(...keys); },
      keyOf: (raw) => raw?.key || '',
    },
  };
}

/** Ask, then say yes to exactly what was shown. */
async function confirmAndDelete(args, io) {
  const preview = await deletionPreview(args, io);
  assert.ok(preview, 'there is something to confirm');
  return { preview, result: await deleteMedia(args, { ...io, confirmed: preview }) };
}

describe('what the researcher is shown before anything is deleted', () => {
  it('lists the files the names stand for, with their folders', async () => {
    const { io, state } = library({ files: [file('a.jpg', 'night'), file('b.jpg', 'night'), file('c.jpg')], folders: ['night'] });
    const preview = await deletionPreview({ files: ['a.jpg', 'C.JPG'] }, io);
    assert.equal(preview.kind, 'delete_media');
    assert.equal(preview.count, 2);
    assert.deepEqual(preview.names, ['c.jpg', 'night/a.jpg']);
    assert.deepEqual(preview.folders, [{ folder: '/', files: 1 }, { folder: 'night', files: 1 }]);
    assert.equal(preview.libraryFiles, 3);
    assert.equal(preview.published, false);
    assert.match(preview.fingerprint, /^2-[0-9a-f]{16}$/);
    assert.equal(state.saves.length, 0);
  });

  it('what is stored for the confirmation passes the secret filter untouched', async () => {
    const { io } = library({ files: [file('a.jpg', 'night')] });
    const preview = await deletionPreview({ files: ['a.jpg'] }, io);
    assert.deepEqual(redactSecrets(preview), preview);
  });

  it('a long list shows the first 30 and how many more', async () => {
    const files = Array.from({ length: 45 }, (_, i) => file(`st${String(i).padStart(2, '0')}.jpg`, 'streets'));
    const preview = await deletionPreview({ fromFolder: 'streets' }, library({ files }).io);
    assert.equal(preview.count, 45);
    assert.equal(preview.names.length, 30);
    assert.equal(preview.more, 15);
  });

  it('says what the published version still shows, which folder of the survey goes empty and which files the page names', async () => {
    const files = [file('a.jpg', 'streets'), file('b.jpg', 'streets'), file('c.jpg')];
    const { io } = library({ files, reads: ['streets'], pageExtra: 'var first = "a.jpg";', published: [files[0], files[2]] });
    const preview = await deletionPreview({ fromFolder: 'streets' }, io);
    assert.equal(preview.published, true);
    assert.equal(preview.inPublished, 1);
    assert.deepEqual(preview.surveyFoldersEmptied, ['streets']);
    assert.deepEqual(preview.namedInSurvey, ['a.jpg']);
  });

  it('nothing to confirm when no file matches, a name is not in the library, or nothing is named', async () => {
    const { io } = library({ files: [file('a.jpg', 'night')], folders: ['night'] });
    assert.equal(await deletionPreview({ files: ['zz.jpg'] }, io), null);
    assert.equal(await deletionPreview({ files: ['a.jpg', 'zz.jpg'] }, io), null);
    assert.equal(await deletionPreview({ nameContains: 'park' }, io), null);
    assert.equal(await deletionPreview({ fromFolder: 'nowhere' }, io), null);
    assert.equal(await deletionPreview({}, io), null);
  });
});

describe('deleting after the researcher said yes', () => {
  it('takes the files off the list in one save and deletes their stored objects', async () => {
    const { io, state } = library({ files: [file('a.jpg', 'night'), file('b.jpg', 'night'), file('c.jpg')], folders: ['night'] });
    const { result } = await confirmAndDelete({ files: ['a.jpg', 'c.jpg'] }, io);
    assert.equal(result.saved, true);
    assert.equal(result.librarySaved, true);
    assert.equal(result.filesDeleted, 2);
    assert.deepEqual(result.deletedNames, ['c.jpg', 'night/a.jpg']);
    assert.equal(result.libraryFiles, 1);
    assert.equal(result.pageChanged, false);
    assert.match(result.summary, /Deleted 2 files/);
    assert.match(result.note, /cannot be brought back/);
    assert.equal(state.saves.length, 1);
    assert.deepEqual(state.images.map((f) => f.name), ['b.jpg']);
    assert.deepEqual(state.objects.sort(), [`${PREFIX}c.jpg`, `${PREFIX}night/a.jpg`]);
  });

  it('every file directly in a folder, or those whose name holds a word', async () => {
    const files = [file('n1.jpg', 'night'), file('n2.jpg', 'night'), file('deep.jpg', 'night/old'), file('day_n1.jpg')];
    const first = library({ files, folders: ['night'] });
    const whole = await confirmAndDelete({ fromFolder: 'night' }, first.io);
    assert.equal(whole.result.filesDeleted, 2);
    assert.deepEqual(first.state.images.map((f) => f.name), ['deep.jpg', 'day_n1.jpg']);
    const second = library({ files, folders: ['night'] });
    const byWord = await confirmAndDelete({ nameContains: 'N1' }, second.io);
    assert.equal(byWord.result.filesDeleted, 2);
    const third = library({ files, folders: ['night'] });
    const rootOnly = await confirmAndDelete({ fromFolder: '/' }, third.io);
    assert.deepEqual(rootOnly.result.deletedNames, ['day_n1.jpg']);
  });

  it('a file the published version shows keeps its stored object, and the result says participants still get it', async () => {
    const files = [file('a.jpg', 'streets'), file('b.jpg', 'streets')];
    const { io, state } = library({ files, published: [files[0]] });
    const { result } = await confirmAndDelete({ fromFolder: 'streets' }, io);
    assert.equal(result.filesDeleted, 2);
    assert.equal(result.inPublished, 1);
    assert.equal(result.needsPublish, true);
    assert.match(result.note, /participants still get it until the study is published again/);
    assert.deepEqual(state.objects, [`${PREFIX}streets/b.jpg`]);
    assert.deepEqual(state.images, []);
  });

  it('never deletes an object outside the study, or one a file that stays also points to', async () => {
    const shared = { name: 'tpl.jpg', key: 'templates/t1/tpl.jpg', url: `${BASE}templates/t1/tpl.jpg`, type: 'image' };
    const twin = { ...file('a.jpg'), name: 'a-copy.jpg' };
    const { io, state } = library({ files: [shared, file('a.jpg'), twin] });
    const { result } = await confirmAndDelete({ files: ['tpl.jpg', 'a.jpg'] }, io);
    assert.equal(result.filesDeleted, 2);
    assert.deepEqual(state.objects, []);
    assert.deepEqual(state.images.map((f) => f.name), ['a-copy.jpg']);
  });

  it('warns when a folder the survey reads is left empty and when the page names a deleted file', async () => {
    const files = [file('a.jpg', 'streets'), file('b.jpg', 'streets'), file('c.jpg', 'other')];
    const { io } = library({ files, reads: ['streets'], pageExtra: 'show("b.jpg")' });
    const { result } = await confirmAndDelete({ fromFolder: 'streets' }, io);
    assert.deepEqual(result.surveyFoldersNowEmpty, ['streets']);
    assert.deepEqual(result.namedInSurvey, ['b.jpg']);
    assert.deepEqual(result.emptyFolders, ['streets']);
    assert.match(result.note, /IMPORTANT.*"streets".*holds no file/);
    assert.match(result.note, /names b\.jpg/);
    assert.match(result.note, /removeFolder/);
  });

  it('a storage failure does not undo the deletion from the list', async () => {
    const { io, state } = library({ files: [file('a.jpg')] });
    const preview = await deletionPreview({ files: ['a.jpg'] }, io);
    const result = await deleteMedia({ files: ['a.jpg'] }, { ...io, confirmed: preview, deleteObjects: async () => { throw new Error('R2 down'); } });
    assert.equal(result.filesDeleted, 1);
    assert.deepEqual(state.images, []);
  });
});

describe('nothing is deleted without the researcher\'s yes to exactly this list', () => {
  it('not confirmed: nothing', async () => {
    const { io, state } = library({ files: [file('a.jpg')] });
    const result = await deleteMedia({ files: ['a.jpg'] }, io);
    assert.equal(result.saved, false);
    assert.equal(result.notConfirmed, true);
    assert.equal(state.saves.length, 0);
    assert.deepEqual(state.objects, []);
  });

  it('the library changed after they confirmed: nothing, and the reply is told why', async () => {
    const { io, state } = library({ files: [file('n1.jpg', 'night'), file('n2.jpg', 'night')] });
    const preview = await deletionPreview({ fromFolder: 'night' }, io);
    state.images = [...state.images, file('n3.jpg', 'night')];
    const result = await deleteMedia({ fromFolder: 'night' }, { ...io, confirmed: preview });
    assert.equal(result.saved, false);
    assert.equal(result.libraryChanged, true);
    assert.equal(result.matchesNow, 3);
    assert.equal(state.saves.length, 0);
    assert.equal(state.images.length, 3);
  });

  it('a yes to another list does not count', async () => {
    const { io, state } = library({ files: [file('a.jpg'), file('b.jpg')] });
    const preview = await deletionPreview({ files: ['a.jpg'] }, io);
    const result = await deleteMedia({ files: ['b.jpg'] }, { ...io, confirmed: preview });
    assert.equal(result.libraryChanged, true);
    assert.equal(state.images.length, 2);
  });

  it('a name that is not in the library, or in two folders, deletes nothing at all', async () => {
    const { io, state } = library({ files: [file('a.jpg', 'day'), file('a.jpg', 'night'), file('b.jpg')] });
    const missing = await deleteMedia({ files: ['b.jpg', 'zz.jpg'] }, { ...io, confirmed: { fingerprint: 'x' } });
    assert.equal(missing.nothingDeleted, true);
    assert.equal(missing.nameMismatch, true);
    assert.deepEqual(missing.notFound, ['zz.jpg']);
    assert.equal(missing.summary, 'Nothing deleted: not in the library: zz.jpg');
    assert.deepEqual(missing.namesLeftAsTheyAre, ['b.jpg']);
    assert.match(missing.note, /NO file was deleted/);
    const twice = await deleteMedia({ files: ['a.jpg'] }, { ...io, confirmed: { fingerprint: 'x' } });
    assert.deepEqual(twice.ambiguous, [{ name: 'a.jpg', folders: ['day', 'night'] }]);
    const exact = await confirmAndDelete({ files: ['night/a.jpg'] }, io);
    assert.equal(exact.result.filesDeleted, 1);
    assert.equal(state.saves.length, 1);
    assert.deepEqual(state.images.map((f) => `${f.folder || ''}/${f.name}`), ['day/a.jpg', '/b.jpg']);
  });

  it('wrong arguments are refused', async () => {
    const { io } = library({ files: [file('a.jpg')] });
    await assert.rejects(() => deleteMedia({}, io), (error) => error.code === 'INVALID_MEDIA_DELETE');
    await assert.rejects(() => deleteMedia({ files: ['a.jpg'], nameContains: 'a' }, io), (error) => error.code === 'INVALID_MEDIA_DELETE');
  });
});

describe('small helpers', () => {
  it('the same list gives the same fingerprint whatever its order', () => {
    assert.equal(fingerprintOf(['b', 'a']), fingerprintOf(['a', 'b']));
    assert.notEqual(fingerprintOf(['a', 'b']), fingerprintOf(['a', 'c']));
    assert.notEqual(fingerprintOf(['a']), fingerprintOf(['a', 'a']));
  });

  it('a file counts as named by the survey only as a whole name', () => {
    const config = { pages: [{ elements: [{ type: 'image', imageLink: `${BASE}${PREFIX}streets/st11.jpg` }] }], spSite: { html: '<img src="media/night 01.jpg"><script>var x = ["p1.png"]</script>' } };
    assert.deepEqual(filesNamedInSurvey(config, ['st1.jpg', 'st11.jpg', '1.jpg', 'p1.png', 'night 01.jpg', 'other.jpg']), ['st11.jpg', 'p1.png', 'night 01.jpg']);
    assert.deepEqual(filesNamedInSurvey({}, ['a.jpg']), []);
  });
});

describe('the registry asks with the tool\'s own list, and passes on what was confirmed', () => {
  const tool = (calls) => ({
    name: MEDIA_DELETE_TOOL,
    risk: 'delete',
    minPermission: 'edit_draft',
    approvalPreview: async (args) => (args.files?.length ? { kind: 'delete_media', count: args.files.length, fingerprint: 'k1' } : null),
    execute: async (args, ctx) => { calls.push({ args, confirmed: ctx.confirmed || null }); return { ok: true }; },
  });

  it('first time: the gate gets the preview and the tool does not run', async () => {
    const calls = [];
    const asked = [];
    const registry = createToolRegistry([tool(calls)]);
    await assert.rejects(() => registry.execute(MEDIA_DELETE_TOOL, { files: ['a.jpg'] }, {
      permission: 'edit_draft',
      toolCallId: 'c1',
      approvedToolCalls: new Set(),
      approvalGate: async (request) => { asked.push(request); throw Object.assign(new Error('wait'), { code: 'APPROVAL_REQUIRED' }); },
    }), (error) => error.code === 'APPROVAL_REQUIRED');
    assert.equal(calls.length, 0);
    assert.deepEqual(asked[0].preview, { kind: 'delete_media', count: 1, fingerprint: 'k1' });
    assert.equal(asked[0].risk, 'delete');
  });

  it('nothing to confirm: no question, the tool runs and reports', async () => {
    const calls = [];
    const registry = createToolRegistry([tool(calls)]);
    await registry.execute(MEDIA_DELETE_TOOL, {}, {
      permission: 'edit_draft',
      toolCallId: 'c1',
      approvedToolCalls: new Set(),
      approvalGate: async () => assert.fail('must not ask'),
    });
    assert.deepEqual(calls, [{ args: {}, confirmed: null }]);
  });

  it('after the yes: the tool gets what was confirmed', async () => {
    const calls = [];
    const registry = createToolRegistry([tool(calls)]);
    await registry.execute(MEDIA_DELETE_TOOL, { files: ['a.jpg'] }, {
      permission: 'edit_draft',
      toolCallId: 'c1',
      approvedToolCalls: new Set(['c1']),
      approvalGate: async () => assert.fail('must not ask again'),
      confirmedPreview: async (id) => ({ fingerprint: `stored-${id}` }),
    });
    assert.deepEqual(calls[0].confirmed, { fingerprint: 'stored-c1' });
  });

  it('the model is not shown the hook', () => {
    const listed = createToolRegistry([tool([])]).list()[0];
    assert.equal('approvalPreview' in listed, false);
    assert.equal('risk' in listed, false);
  });
});

describe('the Assistant has the tool where it may change the study', () => {
  it('in SP-Scheme and Classic mode, asking first, and not in a mode that only answers', () => {
    for (const mode of ['spscheme', 'agent']) {
      const made = createDesignerTools({ assistantMode: mode }).find((item) => item.name === MEDIA_DELETE_TOOL);
      assert.ok(made, mode);
      assert.equal(made.risk, 'delete');
      assert.equal(typeof made.approvalPreview, 'function');
      assert.match(made.description, /asks them to confirm/);
    }
    const policy = getAssistantModePolicy('question');
    const offered = applyAssistantModeToTools(createDesignerTools({ assistantMode: 'question' }), policy).map((item) => item.name);
    assert.equal(offered.includes(MEDIA_DELETE_TOOL), false);
  });

  it('both prompts, the mode text and the platform facts name it; the tidy tool points to it', () => {
    assert.match(DESIGNER_SYSTEM, /survey_delete_media/);
    assert.match(SP_SCHEME_DESIGNER_SYSTEM, /survey_delete_media/);
    assert.match(getAssistantModePolicy('spscheme').systemPrompt, /survey_delete_media/);
    assert.match(PLATFORM_FACTS, /Image library:.*survey_delete_media/);
    const tidy = createDesignerTools({ assistantMode: 'spscheme' }).find((item) => item.name === MEDIA_ORGANIZE_TOOL);
    assert.match(tidy.description, /survey_delete_media/);
  });
});

describe('a request to delete files from the library is never read as a change to the survey', () => {
  const asks = [
    '把 night 文件夹里的图都删掉',
    '删除 night 文件夹里的图',
    '帮我删 salou_05.jpg',
    '把 reus_01.jpg 和 reus_02.jpg 删掉',
    '图片库里名字带 test 的都删了',
    '清空 old 文件夹',
    '把 a.png、b.png 从图片库删除',
    'Delete salou_05.jpg',
    'Delete everything in the night folder',
    'Remove all files whose name has test from the image library',
    'empty the old folder',
  ];
  const others = [
    '把第二题的图片删掉',
    '把这道题里的 a.jpg 删掉',
    '怎么删图片库里的图',
    '不要删 night 文件夹里的图',
    "Don't delete the night folder",
    'remove the image from question 2',
    'Delete the question about safety',
    '把标题删掉',
    '把评分题删了',
  ];
  for (const classify of [classifyUserIntent, classifyInBrowser]) {
    it(`server and browser agree (${classify === classifyUserIntent ? 'server' : 'browser'})`, () => {
      asks.forEach((message) => {
        const intent = classify(message, 'spscheme');
        assert.equal(intent.mediaLibrary, true, message);
        assert.equal(intent.draftWrite, false, message);
      });
      others.forEach((message) => assert.equal(classify(message, 'spscheme').mediaLibrary, false, message));
    });
  }

  it('asked and not called: reminded once; called: no reminder', () => {
    const remind = notDoneReminder({ intent: classifyUserIntent('把 night 文件夹里的图都删掉', 'spscheme'), hasStudyTools: true });
    assert.match(remind('好的', { succeeded: [] }), /survey_delete_media/);
    assert.equal(remind('好的', { succeeded: [MEDIA_DELETE_TOOL] }), '');
  });
});

describe('a reply after a name that is not in the library', () => {
  const mismatch = { saved: false, nothingDeleted: true, nameMismatch: true, notFound: ['salou_06.jpg'], notFoundCount: 1, namesLeftAsTheyAre: ['salou_05.jpg'] };

  it('ends with the platform\'s own facts, whatever the model wrote', () => {
    // Seen live with a weak model: "only salou_05.jpg was deleted" although nothing was.
    const zh = libraryReplyFacts('salou_06.jpg 不在图片库中，只有 salou_05.jpg 被删除了。', mismatch);
    assert.match(zh, /平台核对：这次没有删除任何文件。图片库里没有：salou_06\.jpg。salou_05\.jpg 在图片库里，还没有删/);
    const en = libraryReplyFacts('Only salou_05.jpg was deleted.', mismatch);
    assert.match(en, /Platform check: no file was deleted this time\. Not in the image library: salou_06\.jpg\. salou_05\.jpg is in the library and was left as it is/);
    // Not added twice.
    assert.equal(libraryReplyFacts(zh, mismatch), zh);
  });

  it('says nothing after a deletion, a move, or when no library tool ran', () => {
    assert.equal(libraryReplyFacts('好的。', null), '好的。');
    assert.equal(libraryReplyFacts('已删除。', { saved: true, librarySaved: true, filesDeleted: 1 }), '已删除。');
    assert.equal(libraryReplyFacts('没有符合的文件。', { saved: false, nothingDeleted: true, noMatch: true }), '没有符合的文件。');
    assert.equal(nameMismatchNote({ nothingDeleted: true, ambiguous: [{ name: 'a.jpg', folders: ['x', 'y'] }] }, '好'), '');
  });

  it('a move that stopped the same way is told the same way', () => {
    const moved = nameMismatchNote({ nothingMoved: true, notFound: ['a.jpg', 'b.jpg'], notFoundCount: 5, namesLeftAsTheyAre: ['c.jpg', 'd.jpg'] }, '好');
    assert.match(moved, /这次没有移动任何文件。图片库里没有：a\.jpg、b\.jpg 等 5 个。c\.jpg、d\.jpg 在图片库里，还没有动；要只移这些/);
  });
});

describe('a "platform check" line the model wrote itself', () => {
  it('is taken out: only the platform writes that line', () => {
    const reply = 'night 文件夹里没有 salou_77.jpg，所以无法移动。\n\n（平台核对：图片库中 night 文件夹为空，没有 salou_77.jpg。）';
    assert.equal(withoutOwnPlatformCheck(reply), 'night 文件夹里没有 salou_77.jpg，所以无法移动。');
    assert.equal(libraryReplyFacts(reply, null), 'night 文件夹里没有 salou_77.jpg，所以无法移动。');
    assert.equal(withoutOwnPlatformCheck('Done.\n\n(Platform check: all files moved.)\n\nAnything else?'), 'Done.\n\nAnything else?');
  });
  it('leaves a reply without such a line as it is, and a reply that is only that line too', () => {
    assert.equal(withoutOwnPlatformCheck('已删除 salou_05.jpg。'), '已删除 salou_05.jpg。');
    assert.equal(withoutOwnPlatformCheck('（平台核对：没有删除。）'), '（平台核对：没有删除。）');
  });
  it('the platform\'s own line is written once, after the model\'s copy is removed', () => {
    const report = { nothingDeleted: true, nameMismatch: true, notFound: ['salou_06.jpg'], namesLeftAsTheyAre: ['salou_05.jpg'] };
    const out = libraryReplyFacts('没有删除。\n\n（平台核对：只删了 salou_05.jpg。）', report);
    assert.equal(out.match(/平台核对/g).length, 1);
    assert.ok(out.includes('这次没有删除任何文件'));
    assert.ok(!out.includes('只删了'));
  });
});
