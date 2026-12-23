import { useEffect, useRef, useState } from 'react';
import { BackHandler, useWindowDimensions } from 'react-native';
import { BugReportModal } from '../menu/BugReportModal';
import { setOrientation } from '../platform/orientation';
import type { SettingsApi } from './api';

/** The form waits for the turn to portrait; the fallback covers a device that never rotates. */
const SETTLE_MS = 350;
const TURN_TIMEOUT_MS = 1500;

type Stage = 'closed' | 'turning' | 'open';

/**
 * The bug form is drawn in portrait: Settings opened over the world's landscape turns for it and
 * back on every exit. The state lives in SettingsScreen, which the turn does not remount (the
 * section body does: split and portrait layouts differ), and the form is presented once the turn
 * has settled, since iOS does not present a Modal mid-rotation.
 */
export function useReportBug(api: SettingsApi) {
  const { width, height } = useWindowDimensions();
  const [stage, setStage] = useState<Stage>('closed');
  const turned = useRef(false);
  const apiRef = useRef(api);
  apiRef.current = api;

  const turnBack = () => {
    if (turned.current) {
      turned.current = false;
      setOrientation('landscape');
    }
  };
  const close = () => {
    setStage('closed');
    turnBack();
  };
  const open = () => {
    if (width > height) {
      turned.current = true;
      setOrientation('portrait');
      setStage('turning');
    } else {
      setStage('open');
    }
  };

  const portrait = width <= height;
  useEffect(() => {
    if (stage !== 'turning') {
      return;
    }
    const settle = portrait ? setTimeout(() => setStage('open'), SETTLE_MS) : 0;
    const giveUp = setTimeout(() => setStage('open'), TURN_TIMEOUT_MS);
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      close();
      return true;
    });
    return () => {
      settle && clearTimeout(settle);
      clearTimeout(giveUp);
      sub.remove();
    };
    // `close` only reads refs and setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, portrait]);

  // Leaving Settings with the form up (back, sign-out) must not strand the world in portrait; a
  // session that left the world has nothing to turn back to.
  useEffect(
    () => () => {
      if (turned.current && apiRef.current.canCaptureScreenshot()) {
        setOrientation('landscape');
      }
    },
    [],
  );

  const modal =
    stage === 'open' ? (
      <BugReportModal
        capture={api.canCaptureScreenshot() ? api.captureScreenshot : undefined}
        onSubmit={form =>
          api.submitBugReport({
            category: form.category ?? '',
            description: form.description,
            screenshots: form.screenshots,
          })
        }
        onSent={turnBack}
        onClose={close}
      />
    ) : null;

  return { open, modal };
}
