import { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppText,
  ByLine,
  CoverImage,
  Dialog,
  Icon,
  IconButton,
  LoaderBar,
  space,
  Tip,
  u,
} from '@dcl/ui-native';
import { mockArt } from '../discover/Thumb';
import type { LoadingProgress } from '../hud/types';
import { t } from '../i18n';
import {
  LoadingPhase,
  percentLabel,
  progressLabel,
  progressValue,
  randomTipIndex,
  type Tip as LoadingTip,
  TIP_ROTATE_MS,
  tipAt,
} from './loadingModel';

export type CoverPlace = { title: string; creator?: string; image?: string };

const FADE_MS = 300;

/** Full-screen loading cover (`Loading-Tip01..03`); `place` undefined means the place data has not
 * arrived yet. */
export function LoadingCover({
  place,
  phase,
  progress,
  tip,
  startTip,
  onClose,
  onReload,
  onStartAnyway,
  onGone,
}: {
  place?: CoverPlace;
  phase: LoadingPhase;
  progress: LoadingProgress;
  /** Pins one tip; otherwise tips rotate. */
  tip?: LoadingTip;
  /** First tip of the rotation; a random one by default. */
  startTip?: number;
  onClose: () => void;
  onReload: () => void;
  onStartAnyway: () => void;
  onGone?: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [tipIndex, setTipIndex] = useState(() => startTip ?? randomTipIndex());
  const opacity = useRef(new Animated.Value(1)).current;
  const [gone, setGone] = useState(false);

  useEffect(() => {
    if (tip || phase === 'finished') {
      return undefined;
    }
    const timer = setInterval(() => setTipIndex(i => i + 1), TIP_ROTATE_MS);
    return () => clearInterval(timer);
  }, [tip, phase]);

  useEffect(() => {
    if (phase !== 'finished') {
      opacity.setValue(1);
      setGone(false);
      return;
    }
    Animated.timing(opacity, {
      toValue: 0,
      duration: FADE_MS,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) {
        setGone(true);
        onGone?.();
      }
    });
  }, [phase, opacity, onGone]);

  if (gone) {
    return null;
  }
  const title = place?.title || t('LOADING_ENJOY_EXPERIENCE');
  const shown = tip ?? tipAt(tipIndex);
  return (
    <Animated.View
      style={[styles.root, { opacity }]}
      pointerEvents={phase === 'finished' ? 'none' : 'auto'}
    >
      <CoverImage
        uri={place?.image}
        art={place?.image ? mockArt(place.image) : undefined}
      />

      <View
        style={[
          styles.content,
          {
            paddingTop: Math.max(insets.top, space['64']),
            paddingBottom: Math.max(insets.bottom, space['44']),
            paddingLeft: Math.max(insets.left, space['80']),
            paddingRight: Math.max(insets.right, space['80']),
          },
        ]}
      >
        <View style={styles.upper}>
          <View style={styles.closeRow}>
            <IconButton
              icon="close"
              onPress={onClose}
              accessibilityLabel={t('LOADING_CLOSE')}
            />
          </View>
          <View style={styles.column}>
            <View style={styles.info}>
              <Icon name="nameLogo" size={29} />
              <View style={styles.infoPlace}>
                <AppText variant="Loading/Title" numberOfLines={2}>
                  {title}
                </AppText>
                {place?.creator ? (
                  <ByLine
                    label={t('LOADING_BY')}
                    name={place.creator}
                    variant="emphasis"
                    numberOfLines={1}
                  />
                ) : null}
              </View>
            </View>
            <Tip icon={shown.icon} text={t(shown.key)} />
          </View>
        </View>
        <LoaderBar
          progress={progressValue(progress.percent)}
          caption={t('LOADING_PROGRESS', progressLabel(progress))}
          value={percentLabel(progress.percent)}
        />
      </View>

      <Dialog
        visible={phase === 'slow'}
        title={t('MODAL_SCENE_TIMEOUT_TITLE')}
        body={t('MODAL_SCENE_TIMEOUT_BODY')}
        onRequestClose={onStartAnyway}
        buttons={[
          {
            label: t('MODAL_SCENE_TIMEOUT_PRIMARY'),
            tone: 'secondary',
            onPress: onReload,
          },
          { label: t('MODAL_SCENE_TIMEOUT_SECONDARY'), onPress: onStartAnyway },
        ]}
      />
      <Dialog
        visible={phase === 'failed'}
        title={t('LOADING_FAILED_TITLE')}
        body={t('LOADING_FAILED_BODY')}
        icon="alert"
        onRequestClose={onClose}
        buttons={[
          {
            label: t('LOADING_FAILED_BACK'),
            tone: 'secondary',
            onPress: onClose,
          },
          { label: t('LOADING_FAILED_RETRY'), onPress: onReload },
        ]}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: { ...StyleSheet.absoluteFill },
  content: { flex: 1, justifyContent: 'space-between' },
  upper: { gap: space.lg },
  closeRow: { alignItems: 'flex-end' },
  // Figma's Content is 424 px tall whatever the title: the tips sit on its bottom edge.
  column: { width: u(300), height: u(212), justifyContent: 'space-between' },
  info: { gap: space.lg },
  infoPlace: { gap: space.sm },
});
