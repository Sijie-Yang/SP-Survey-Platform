import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MEDIA_ORGANIZE_NOT_DONE_NOTE,
  MEDIA_ORGANIZE_TOOL,
  cleanFolder,
  foldersTheSurveyReads,
  organizeMedia,
} from '../mediaOrganize.mjs';
import { createDesignerTools } from './designerTools.mjs';
import { applyAssistantModeToTools, getAssistantModePolicy } from './modes.mjs';
import { DESIGNER_SYSTEM, SP_SCHEME_DESIGNER_SYSTEM, notDoneReminder } from './designerChat.mjs';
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
const page = (folders) => `<!doctype html><html><body><script type="application/json" id="sp-scheme">${JSON.stringify({ survey: { title: 'S', mediaFolders: folders, pages: [] } })}</script><script>${folders.map((f) => `SPSite.getMedia('${f}');`).join('')}</script></body></html>`;

function library({ files = [], folders = [], tags = {}, reads = null, linked = null, publishedVersion = 0, classic = null } = {}) {
  const state = {
    images: files,
    settings: { mediaFolders: folders, mediaFolderTags: tags, other: 'kept' },
    saves: [],
    links: [],
  };
  const surveyConfig = classic
    ? { title: 'S', pages: [{ name: 'p', elements: classic }] }
    : { title: 'S', pages: [], ...(reads ? { spSite: { id: 'site_1', html: page(reads), mediaFolders: linked ?? reads } } : {}) };
  return {
    state,
    io: {
      read: async () => ({
        preloadedImages: JSON.parse(JSON.stringify(state.images)),
        imageDatasetConfig: JSON.parse(JSON.stringify(state.settings)),
        prefix: PREFIX,
        surveyConfig,
        publishedVersion,
      }),
      save: async (next) => {
        state.saves.push(next);
        if (next.preloadedImages) state.images = next.preloadedImages;
        if (next.imageDatasetConfig) state.settings = next.imageDatasetConfig;
        return { success: true };
      },
      linkFolder: async (folder) => { state.links.push(folder); return true; },
    },
  };
}
const folderOf = (state, name) => state.images.find((entry) => entry.name === name)?.folder ?? '';

describe('a new folder for the researcher', () => {
  it('adds an empty folder and keeps the other settings of the library', async () => {
    const { state, io } = library({ files: [file('a.jpg')], folders: ['day'], tags: { day: 'set' } });
    const result = await organizeMedia({ newFolder: 'Night walk!' }, io);
    assert.equal(result.summary, 'Folder "Night_walk" added');
    assert.equal(result.librarySaved, true);
    assert.equal(result.folderAdded, 'Night_walk');
    assert.deepEqual(state.settings.mediaFolders, ['day', 'Night_walk']);
    assert.deepEqual(state.settings.mediaFolderTags, { day: 'set' });
    assert.equal(state.settings.other, 'kept');
    assert.equal(state.saves.length, 1);
    assert.equal('preloadedImages' in state.saves[0], false, 'the file list is not written for a new folder');
    assert.deepEqual(result.folders, [{ folder: '/', files: 1 }, { folder: 'day', files: 0 }, { folder: 'Night_walk', files: 0 }]);
  });

  it('says so when the folder is there already, and refuses a name with no usable character', async () => {
    const { state, io } = library({ files: [file('a.jpg', 'night')] });
    const same = await organizeMedia({ newFolder: 'night' }, io);
    assert.equal(same.settingUnchanged, true);
    assert.equal(same.summary, 'Folder "night" already exists');
    assert.equal(state.saves.length, 0);
    await assert.rejects(() => organizeMedia({ newFolder: '../..' }, io), (error) => error.code === 'INVALID_MEDIA_ORGANIZE' && error.path === 'newFolder');
    assert.equal(cleanFolder('a/../b c/.'), 'a/b_c');
    assert.equal(cleanFolder('夜晚 街道'), '夜晚_街道');
  });
});

describe('moving files', () => {
  it('moves the named files, and only where the library lists them', async () => {
    const { state, io } = library({ files: [file('a.jpg'), file('b.jpg'), file('c.jpg', 'day')] });
    const result = await organizeMedia({ files: ['a.jpg', 'B.JPG'], toFolder: 'night' }, io);
    assert.equal(result.summary, 'Moved 2 files to folder "night"');
    assert.equal(result.moved, 2);
    assert.deepEqual(result.movedNames, ['a.jpg', 'b.jpg']);
    assert.equal(folderOf(state, 'a.jpg'), 'night');
    assert.equal(folderOf(state, 'b.jpg'), 'night');
    assert.equal(folderOf(state, 'c.jpg'), 'day');
    const moved = state.images.find((entry) => entry.name === 'a.jpg');
    assert.equal(moved.key, `${PREFIX}a.jpg`, 'the stored object stays where it is');
    assert.equal(moved.url, `${BASE}${PREFIX}a.jpg`, 'and so does its link');
    assert.equal(moved.logicalFolder, 'night');
    assert.ok(state.settings.mediaFolders.includes('night'));
    assert.match(result.note, /nothing was deleted or renamed/);
    assert.equal(result.pageChanged, false);
  });

  it('a file whose folder comes from where it is stored can be moved out, and its old folder stays on the list', async () => {
    const stored = { name: 'x.jpg', key: `${PREFIX}day/x.jpg`, url: `${BASE}${PREFIX}day/x.jpg` };
    const { state, io } = library({ files: [stored] });
    const result = await organizeMedia({ fromFolder: 'day', toFolder: '/' }, io);
    assert.equal(result.summary, 'Moved 1 file out of folders');
    assert.equal(result.toFolder, '/');
    assert.equal(state.images[0].folder, '');
    assert.equal(state.images[0].logicalFolder, '');
    assert.deepEqual(state.settings.mediaFolders, ['day']);
    assert.deepEqual(result.folders, [{ folder: '/', files: 1 }, { folder: 'day', files: 0 }]);
  });

  it('moves a whole folder, the root, or the files whose name holds a word', async () => {
    const files = [file('night_01.jpg'), file('night_02.jpg'), file('day_01.jpg'), file('n1.jpg', 'old'), file('n2.jpg', 'old'), file('deep.jpg', 'old/sub')];
    const a = library({ files });
    const byWord = await organizeMedia({ nameContains: 'NIGHT', toFolder: 'night' }, a.io);
    assert.equal(byWord.moved, 2);
    assert.equal(folderOf(a.state, 'day_01.jpg'), '');
    const b = library({ files });
    const whole = await organizeMedia({ fromFolder: 'old', toFolder: 'streets' }, b.io);
    assert.equal(whole.moved, 2, 'the files directly in the folder, not those of a folder inside it');
    assert.equal(folderOf(b.state, 'deep.jpg'), 'old/sub');
    const c = library({ files });
    const root = await organizeMedia({ fromFolder: '/', toFolder: 'streets' }, c.io);
    assert.equal(root.moved, 3);
    const d = library({ files });
    const both = await organizeMedia({ fromFolder: '', nameContains: 'day', toFolder: 'day' }, d.io);
    assert.equal(both.moved, 1);
  });

  it('moves nothing when a name is not in the library or is in several folders', async () => {
    const { state, io } = library({ files: [file('a.jpg', 'day'), file('a.jpg', 'night'), file('b.jpg')] });
    const missing = await organizeMedia({ files: ['b.jpg', 'zzz.jpg'], toFolder: 'x' }, io);
    assert.equal(missing.saved, false);
    assert.equal(missing.nothingMoved, true);
    assert.deepEqual(missing.notFound, ['zzz.jpg']);
    assert.equal(missing.summary, 'Nothing moved: not in the library: zzz.jpg');
    // The name that IS there is named too, so nobody has to guess which one was wrong.
    assert.deepEqual(missing.namesLeftAsTheyAre, ['b.jpg']);
    assert.match(missing.note, /NO file was moved/);
    const twice = await organizeMedia({ files: ['a.jpg'], toFolder: 'x' }, io);
    assert.deepEqual(twice.ambiguous, [{ name: 'a.jpg', folders: ['day', 'night'] }]);
    assert.equal(state.saves.length, 0);
    // "folder/name" or fromFolder says which one.
    const one = await organizeMedia({ files: ['night/a.jpg'], toFolder: 'x' }, io);
    assert.equal(one.moved, 1);
    assert.equal(state.images.filter((entry) => entry.folder === 'x').length, 1);
    assert.equal(state.images.find((entry) => entry.key.endsWith('day/a.jpg')).folder, 'day');
  });

  it('says so when nothing matches, when the files already are there, and when the folder is unknown', async () => {
    const { state, io } = library({ files: [file('a.jpg', 'night')] });
    assert.equal((await organizeMedia({ nameContains: 'dusk', toFolder: 'night' }, io)).noMatch, true);
    const there = await organizeMedia({ files: ['a.jpg'], toFolder: 'night' }, io);
    assert.equal(there.settingUnchanged, true);
    assert.match(there.summary, /already is in folder "night"/);
    const unknown = await organizeMedia({ fromFolder: 'nope', toFolder: 'night' }, io);
    assert.equal(unknown.notFound, true);
    assert.equal(state.saves.length, 0);
  });

  it('refuses a call that asks for two things or does not say where the files go', async () => {
    const { state, io } = library({ files: [file('a.jpg')] });
    await assert.rejects(() => organizeMedia({ newFolder: 'x', files: ['a.jpg'], toFolder: 'x' }, io), (error) => error.code === 'INVALID_MEDIA_ORGANIZE');
    await assert.rejects(() => organizeMedia({ files: ['a.jpg'] }, io), (error) => error.path === 'toFolder');
    await assert.rejects(() => organizeMedia({ toFolder: 'x' }, io), (error) => error.path === 'files');
    assert.equal(state.saves.length, 0);
  });

  it('warns when a folder the survey reads is left empty, and not when files remain', async () => {
    const files = [file('a.jpg', 'streets'), file('b.jpg', 'streets')];
    const all = library({ files, reads: ['streets'] });
    const emptied = await organizeMedia({ fromFolder: 'streets', toFolder: 'archive' }, all.io);
    assert.deepEqual(emptied.surveyFoldersNowEmpty, ['streets']);
    assert.match(emptied.note, /IMPORTANT.*"streets".*no file/);
    const some = library({ files, reads: ['streets'] });
    const kept = await organizeMedia({ files: ['a.jpg'], toFolder: 'archive' }, some.io);
    assert.equal('surveyFoldersNowEmpty' in kept, false);
    // A classic question that names its folder counts too.
    const classic = library({ files, classic: [{ type: 'imagerating', name: 'q', mediaFolders: ['streets'] }] });
    assert.deepEqual((await organizeMedia({ fromFolder: 'streets', toFolder: '/' }, classic.io)).surveyFoldersNowEmpty, ['streets']);
    assert.deepEqual(foldersTheSurveyReads({ pages: [{ elements: [{ mediaFolders: ['a/'] }] }], spSite: { mediaFolders: ['b'] } }).sort(), ['a', 'b']);
  });

  it('links a folder the page reads by name, says when a published version waits, and names twins', async () => {
    const { state, io } = library({ files: [file('a.jpg'), file('a.jpg', 'night')], reads: ['night'], linked: [], publishedVersion: 2 });
    const result = await organizeMedia({ fromFolder: '/', toFolder: 'night' }, io);
    assert.deepEqual(state.links, ['night']);
    assert.equal(result.linkedToPage, true);
    assert.equal(result.needsPublish, true);
    assert.deepEqual(result.sameNameInFolder, ['a.jpg']);
    assert.match(result.note, /published again/);
    // Already linked: no second save of the draft.
    const linked = library({ files: [file('b.jpg')], reads: ['night'] });
    await organizeMedia({ files: ['b.jpg'], toFolder: 'night' }, linked.io);
    assert.deepEqual(linked.state.links, []);
  });
});

describe('removing a folder', () => {
  it('removes an empty one with its tag, and never one that holds files', async () => {
    const { state, io } = library({ files: [file('a.jpg', 'night')], folders: ['old', 'night'], tags: { old: 'category' } });
    const gone = await organizeMedia({ removeFolder: 'old' }, io);
    assert.equal(gone.summary, 'Folder "old" removed');
    assert.equal(gone.folderRemoved, 'old');
    assert.deepEqual(state.settings.mediaFolders, ['night']);
    assert.deepEqual(state.settings.mediaFolderTags, {});
    const full = await organizeMedia({ removeFolder: 'night' }, io);
    assert.equal(full.saved, false);
    assert.equal(full.notEmpty, true);
    assert.equal(full.filesInside, 1);
    assert.equal(state.images.length, 1);
    assert.equal((await organizeMedia({ removeFolder: 'nope' }, io)).notFound, true);
    assert.equal(state.saves.length, 1);
  });
});

describe('with no arguments it only lists', () => {
  it('reports the folders and changes nothing', async () => {
    const { state, io } = library({ files: [file('a.jpg'), file('b.jpg', 'night')], folders: ['empty'] });
    const result = await organizeMedia({}, io);
    assert.equal(result.listed, true);
    assert.equal(result.saved, false);
    assert.equal(result.files, 2);
    assert.deepEqual(result.folders, [{ folder: '/', files: 1 }, { folder: 'empty', files: 0 }, { folder: 'night', files: 1 }]);
    assert.equal(state.saves.length, 0);
  });
});

describe('the Assistant has the tool where it may change the study', () => {
  it('in SP-Scheme and Classic mode, and not in a mode that only answers', () => {
    for (const mode of ['spscheme', 'agent']) {
      const tool = createDesignerTools({ assistantMode: mode }).find((item) => item.name === MEDIA_ORGANIZE_TOOL);
      assert.ok(tool, mode);
      assert.equal(tool.minPermission, 'edit_draft');
      assert.match(tool.description, /deletes no file/);
    }
    const policy = getAssistantModePolicy('question');
    const offered = applyAssistantModeToTools(createDesignerTools({ assistantMode: 'question' }), policy).map((tool) => tool.name);
    assert.equal(offered.includes(MEDIA_ORGANIZE_TOOL), false);
  });

  it('both prompts and the platform facts name it', () => {
    assert.match(DESIGNER_SYSTEM, /survey_organize_media/);
    assert.match(SP_SCHEME_DESIGNER_SYSTEM, /survey_organize_media/);
    assert.match(getAssistantModePolicy('spscheme').systemPrompt, /survey_organize_media/);
    assert.match(PLATFORM_FACTS, /Image library:.*survey_organize_media/);
  });
});

describe('a request to tidy the image library is never read as a change to the survey', () => {
  const asks = [
    '新建一个文件夹 night',
    '帮我建个叫 streets 的文件夹',
    '把 a.jpg 和 b.jpg 放进 night 文件夹',
    '把根目录的图都移到 streets 文件夹',
    '把名字里带 night 的图片归到 night 文件夹里',
    '把 night 文件夹里的图都移出来',
    '整理一下图片库',
    '把空的文件夹 old 删掉',
    '能不能帮我把这些图放进 night 文件夹',
    'Create a folder called night',
    'Move st01.jpg and st02.jpg into the night folder',
    'Put all files with "day" in the name in a folder named day',
    'Remove the empty folder old',
    'make a new folder for the park photos',
  ];
  const others = [
    '怎么新建文件夹',
    '图片库在哪',
    '把评分题改成只用 night 文件夹的图',
    '让第二题从 night 文件夹抽图',
    '把标题改成街道安全感',
    '做一个街景问卷，图片放到 streets 文件夹',
    'how do I create a folder?',
    '加一道题，从 streets 文件夹里抽 3 张图',
    '整理一下问卷的题目顺序',
  ];
  for (const classify of [classifyUserIntent, classifyInBrowser]) {
    it(`${classify === classifyUserIntent ? 'server' : 'browser'}: library requests`, () => {
      asks.forEach((message) => {
        const intent = classify(message, 'spscheme');
        assert.equal(intent.mediaLibrary, true, message);
        assert.equal(intent.draftWrite, false, message);
      });
      others.forEach((message) => assert.equal(classify(message, 'spscheme').mediaLibrary, false, message));
    });
    it(`${classify === classifyUserIntent ? 'server' : 'browser'}: with a change of the survey or a publish in the same message, both are asked`, () => {
      const both = classify('把这些图移到 day 文件夹，然后把标题改成白天的街道', 'spscheme');
      assert.equal(both.mediaLibrary, true);
      assert.equal(both.draftWrite, true);
      const publish = classify('Move everything in the root into the streets folder and publish', 'spscheme');
      assert.deepEqual(publish.goals, ['media_library', 'publish']);
    });
  }
});

describe('asked to tidy the library and answered without the call', () => {
  it('is reminded once, and not when the tool ran or writes are held', () => {
    const remind = notDoneReminder({ intent: { mediaLibrary: true }, hasStudyTools: true });
    assert.equal(remind('好的，已经移好了。', { succeeded: [] }), MEDIA_ORGANIZE_NOT_DONE_NOTE);
    assert.equal(remind('移好了。', { succeeded: [MEDIA_ORGANIZE_TOOL] }), '');
    assert.equal(notDoneReminder({ intent: { mediaLibrary: true }, hasStudyTools: false }), null);
    assert.equal(notDoneReminder({ intent: { mediaLibrary: true }, hasStudyTools: true, held: () => true })('x', { succeeded: [] }), '');
  });
});
