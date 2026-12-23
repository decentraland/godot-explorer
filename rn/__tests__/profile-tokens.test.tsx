// Profile draws its own buttons instead of the shared `Button`, so the tokens are the only thing
// keeping it on the design system: a hardcoded family or fill drifts silently.
import fs from 'node:fs';
import path from 'node:path';
import { act, create } from 'react-test-renderer';
import { colors } from '@dcl/ui-native';
import { EditButton } from '../src/profile/EditButton';
import { EditFooter } from '../src/profile/EditFooter';

const PROFILE = path.join(__dirname, '..', 'src', 'profile');
const sources = fs
  .readdirSync(PROFILE)
  .filter(name => /\.tsx?$/.test(name))
  .map(name => ({
    name,
    text: fs.readFileSync(path.join(PROFILE, name), 'utf8'),
  }));

const render = (element: React.ReactElement) => {
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(element);
  });
  return JSON.stringify(tree.toJSON());
};

describe('profile design-system tokens', () => {
  it('names every font through `fonts`', () => {
    const hardcoded = sources
      .filter(({ text }) => /fontFamily: 'Inter-/.test(text))
      .map(({ name }) => name);
    expect(hardcoded).toEqual([]);
  });

  it('draws EDIT PROFILE on the black 40% fill', () => {
    expect(render(<EditButton onPress={() => {}} />)).toContain(colors.black40);
  });

  it('dims a disabled SAVE with the ruby disabled token, not opacity', () => {
    const footer = (canSave: boolean) =>
      render(
        <EditFooter
          canSave={canSave}
          bottomInset={0}
          onCancel={() => {}}
          onSave={() => {}}
        />,
      );
    expect(footer(false)).toContain(colors.rubyDisabled);
    expect(footer(true)).toContain(colors.ruby);
  });

  it('paints the SAVE bar with the brand fill the edit screen ends on', () => {
    expect(
      render(
        <EditFooter
          canSave
          bottomInset={0}
          onCancel={() => {}}
          onSave={() => {}}
        />,
      ),
    ).toContain(colors.brand);
  });
});
