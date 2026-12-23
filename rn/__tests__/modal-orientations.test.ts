/// <reference types="node" />
import fs from 'fs';
import path from 'path';
import { MODAL_ORIENTATIONS } from '@dcl/ui-native/src/modalOrientations';

// iOS presents a <Modal> in portrait unless told otherwise, and UIKit aborts the app when the
// screen is locked to landscape (in a world): GODOT-EXPLORER-37F.
const RN = path.join(__dirname, '..');
const ROOTS = ['src', 'packages/ui-native/src'].map(dir => path.join(RN, dir));

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return sources(full);
    }
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

/** Every `<Modal ...>` opening tag in the text, props included. */
function modalTags(text: string): string[] {
  const tags: string[] = [];
  const re = /<Modal\b/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    let depth = 0;
    let end = match.index;
    for (; end < text.length; end++) {
      const ch = text[end];
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      else if (ch === '>' && depth === 0) break;
    }
    tags.push(text.slice(match.index, end + 1));
  }
  return tags;
}

describe('React Native modals', () => {
  const tags = ROOTS.flatMap(sources).flatMap(file =>
    modalTags(fs.readFileSync(file, 'utf8')).map(tag => ({
      file: path.relative(RN, file),
      tag,
    })),
  );

  it('finds the modals it guards', () => {
    expect(tags.length).toBeGreaterThan(0);
  });

  it('every <Modal> also supports landscape', () => {
    const portraitOnly = tags
      .filter(
        ({ tag }) =>
          !/supportedOrientations=\{[^}]*'landscape'/.test(tag) &&
          !(tag.includes('supportedOrientations={MODAL_ORIENTATIONS}') &&
            MODAL_ORIENTATIONS?.includes('landscape')),
      )
      .map(({ file }) => file);
    expect(portraitOnly).toEqual([]);
  });
});
