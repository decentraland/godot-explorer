import type { ModalProps } from 'react-native';

/** RN's `Modal` defaults to portrait only. The explorer locks landscape for the world, and UIKit
 * aborts (`UIViewController supportedInterfaceOrientations`) when a modal has no orientation in
 * common with the window, so every design-system modal allows all of them. */
export const MODAL_ORIENTATIONS: ModalProps['supportedOrientations'] = [
  'portrait',
  'portrait-upside-down',
  'landscape',
  'landscape-left',
  'landscape-right',
];
