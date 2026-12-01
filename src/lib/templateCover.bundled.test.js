import fs from 'fs';
import path from 'path';
import { BUNDLED_MEDIA_TEMPLATE_IDS } from './templateCover';

test('bundled-media template list matches public/project_templates/*/images.json', () => {
  const dir = path.join(__dirname, '../../public/project_templates');
  const onDisk = fs.readdirSync(dir)
    .filter((name) => fs.existsSync(path.join(dir, name, 'images.json')))
    .sort();
  expect([...BUNDLED_MEDIA_TEMPLATE_IDS].sort()).toEqual(onDisk);
});
