/* eslint-env jest */
// The catalogue installs itself as the translator of `@dcl/ui-native`, as it does in the app.
require('./src/i18n');

jest.mock('@react-native-clipboard/clipboard', () => ({ setString: jest.fn() }));

// The masked view is a native component shipped as untranspiled Flow: tests render its children.
jest.mock('@react-native-masked-view/masked-view', () => {
  const { View } = require('react-native');
  const { createElement } = require('react');
  return ({ maskElement: _mask, ...props }) => createElement(View, props);
});

// The in-app browser ships untranspiled TypeScript: tests get a browser that is never available.
jest.mock('react-native-inappbrowser-reborn', () => ({
  __esModule: true,
  default: {
    isAvailable: () => Promise.resolve(false),
    open: () => Promise.resolve({ type: 'dismiss' }),
    close: () => {},
  },
}));

// The system photo picker is native: tests pick through `BugReportModal`'s `pick` prop instead.
jest.mock('react-native-image-picker', () => ({
  launchImageLibrary: jest.fn(() => Promise.resolve({ didCancel: true })),
}));
