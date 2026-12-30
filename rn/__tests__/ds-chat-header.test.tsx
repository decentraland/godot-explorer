import { StyleSheet } from 'react-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { ChatHeader, ChatHeaderType, space } from '@dcl/ui-native';

function bar(type: ChatHeaderType) {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(
      <ChatHeader
        title="Nearby"
        actionLabel="Hide"
        onAction={() => {}}
        type={type}
      />,
    );
  });
  const [root] = tree.root.findAll(n => String(n.type) === 'View');
  return StyleSheet.flatten(root.props.style);
}

describe('ChatHeader', () => {
  // Yoga lets an edge's padding win over the axis one, whatever the order.
  it('pads the Focus Mode portrait bar by space.lg on both sides', () => {
    for (const type of ['focusPortrait', 'focusPortraitCollapsed'] as const) {
      const style = bar(type);
      expect(style.paddingLeft).toBe(space.lg);
      expect(style.paddingRight).toBe(space.lg);
    }
  });

  it('keeps the landscape bars on the small left padding', () => {
    expect(bar('focusLandscape').paddingLeft).toBe(space.sm);
    expect(bar('focusLandscapeCollapsed').paddingLeft).toBe(space.sm);
  });
});
