import { hudButtonRects, HUD_SIZES } from '../src/hud/layout';
import { u } from '@dcl/ui-native';

describe('HUD Menu and Chat buttons', () => {
  const insets = { top: 0, left: 0, right: 0, bottom: 0 };

  it('are 40 Figma px apart (space/40)', () => {
    const { menu, chat } = hudButtonRects(insets);
    expect(HUD_SIZES.groupGap).toBe(40);
    expect(chat.left - (menu.left + menu.width)).toBeCloseTo(u(20));
  });
});
