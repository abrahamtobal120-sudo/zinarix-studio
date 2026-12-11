import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { clearFolderLogo, folderLogo, setFolderLogo } from '../src/main/folderLogo';

const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>';
const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'zs-logo-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('folder logo of the side chat list', () => {
  it('is null for a folder without icons and for relative paths', async () => {
    expect(await folderLogo(tmp())).toBeNull();
    expect(await folderLogo('relative/dir')).toBeNull();
  });

  it("finds the project's own icon (favicon) by itself", async () => {
    const d = tmp();
    mkdirSync(join(d, 'public'));
    writeFileSync(join(d, 'public/favicon.svg'), SVG);
    expect(await folderLogo(d)).toMatch(/^data:image\/svg\+xml;base64,/);
  });

  it('prefers .zinarix/logo over the found icons, and clearing it falls back', async () => {
    const d = tmp();
    writeFileSync(join(d, 'favicon.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const pic = join(tmp(), 'mine.svg');
    writeFileSync(pic, SVG);
    expect(await setFolderLogo(d, pic)).toMatch(/^data:image\/svg\+xml/);
    expect(await folderLogo(d)).toMatch(/^data:image\/svg\+xml/);
    await clearFolderLogo(d);
    expect(await folderLogo(d)).toMatch(/^data:image\/png/);
  });

  it('refuses files that are not pictures or too big', async () => {
    const d = tmp();
    const txt = join(tmp(), 'notes.txt');
    writeFileSync(txt, 'hi');
    expect(await setFolderLogo(d, txt)).toBeNull();
    writeFileSync(join(d, 'logo.png'), Buffer.alloc(1024 * 1024 + 1));
    expect(await folderLogo(d)).toBeNull();
  });
});
