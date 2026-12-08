// The world locks landscape on iOS. A `Modal` presented while the app is in landscape and the
// modal does not allow it makes UIKit abort the process (`supportedInterfaceOrientations`), so
// every design-system modal has to declare the full set.
import { ReactElement } from 'react';
import { act, create } from 'react-test-renderer';
import { Modal } from 'react-native';
import {
  ClaimDialog,
  Dialog,
  ModalSpecial,
  OtpDialog,
} from '@dcl/ui-native';
import { MODAL_ORIENTATIONS } from '@dcl/ui-native/src/modalOrientations';

const noop = () => {};

const modals: Array<[string, ReactElement]> = [
  [
    'Dialog',
    <Dialog visible title="t" buttons={[]} onRequestClose={noop} />,
  ],
  [
    'ModalSpecial',
    <ModalSpecial
      visible
      title="t"
      body="b"
      primaryLabel="ok"
      onPrimary={noop}
      onRequestClose={noop}
    />,
  ],
  [
    'OtpDialog',
    <OtpDialog
      visible
      state="default"
      title="t"
      body={<></>}
      code=""
      onChangeCode={noop}
      codeLabel="code"
      errorMessage="bad"
      verifyingLabel="verifying"
      resendPrompt="no mail?"
      resendLabel="resend"
      onResend={noop}
      onRequestClose={noop}
    />,
  ],
  [
    'ClaimDialog',
    <ClaimDialog
      visible
      state="default"
      title="t"
      body="b"
      reward={<></>}
      buttonLabel="claim"
      continueLabel="tap to continue"
      onClaim={noop}
      onRequestClose={noop}
    />,
  ],
];

describe('design-system modals allow every orientation', () => {
  it.each(modals)('%s declares them on its Modal', (_name, node) => {
    let tree!: ReturnType<typeof create>;
    act(() => {
      tree = create(node);
    });
    const modal = tree.root.findAllByType(Modal)[0];
    if (!modal) {
      throw new Error('no Modal rendered');
    }
    expect(modal.props.supportedOrientations).toEqual(MODAL_ORIENTATIONS);
    expect(modal.props.supportedOrientations).toEqual(
      expect.arrayContaining(['portrait', 'landscape-left', 'landscape-right']),
    );
  });
});
