import { useEffect, useRef, useState } from 'react';
import { BackHandler, useWindowDimensions } from 'react-native';
import { BugReportModal } from '../menu/BugReportModal';
import { emptyForm } from '../menu/bugReport';
import { captureWithin } from '../menu/captureWorld';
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
  const [shot, setShot] = useState<string | null>(null);
  const turned = useRef(false);
  const capturing = useRef(false);
  const alive = useRef(true);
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
  const begin = (uri: string | null) => {
    setShot(uri);
    if (width > height) {
      turned.current = true;
      setOrientation('portrait');
      setStage('turning');
    } else {
      setStage('open');
    }
  };
  const beginLatest = useRef(begin);
  beginLatest.current = begin;
  // The world frame is taken before the phone turns; outside a world the form opens empty.
  const open = () => {
    if (capturing.current || stage !== 'closed') {
      return;
    }
    if (!api.canCaptureScreenshot()) {
      begin(null);
      return;
    }
    capturing.current = true;
    captureWithin(api.captureScreenshot).then(uri => {
      capturing.current = false;
      if (alive.current) {
        beginLatest.current(uri);
      }
    });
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
      alive.current = false;
      if (turned.current && apiRef.current.canCaptureScreenshot()) {
        setOrientation('landscape');
      }
    },
    [],
  );

  const modal =
    stage === 'open' ? (
      <BugReportModal
        initial={{ ...emptyForm, screenshots: shot ? [shot] : [] }}
        onSubmit={form =>
          api.submitBugReport({
            category: form.category ?? '',
            description: form.description,
            screenshots: form.screenshots,
          })
        }
        onClose={close}
      />
    ) : null;

  return { open, modal };
}
