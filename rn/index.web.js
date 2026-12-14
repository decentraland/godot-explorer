import { AppRegistry } from 'react-native';
import App from './App';
import { fonts } from '@dcl/ui-native';
// Installs the catalogue as the design system's translator; nothing else at the entry depends on it.
import './src/i18n';

// The native builds ship Inter in the app bundle; on web the families are declared here.
const FACES = {
  [fonts.light]: require('./android/app/src/rnassets/fonts/Inter-Light.ttf'),
  [fonts.regular]: require('./android/app/src/rnassets/fonts/Inter-Regular.ttf'),
  [fonts.medium]: require('./android/app/src/rnassets/fonts/Inter-Medium.ttf'),
  [fonts.semibold]: require('./android/app/src/rnassets/fonts/Inter-SemiBold.ttf'),
  [fonts.bold]: require('./android/app/src/rnassets/fonts/Inter-Bold.ttf'),
  [fonts.extrabold]: require('./android/app/src/rnassets/fonts/Inter-ExtraBold.ttf'),
  [fonts.black]: require('./android/app/src/rnassets/fonts/Inter-Black.ttf'),
  [fonts.italic]: require('./android/app/src/rnassets/fonts/Inter28pt-Italic.ttf'),
};
const style = document.createElement('style');
style.textContent = Object.entries(FACES)
  .map(
    ([family, url]) => `@font-face{font-family:"${family}";src:url("${url}")}`,
  )
  .join('');
document.head.appendChild(style);

AppRegistry.registerComponent('main', () => App);
AppRegistry.runApplication('main', {
  rootTag: document.getElementById('root'),
});
