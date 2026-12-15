import { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Image,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppText,
  colors,
  Dialog,
  Icon,
  IconButton,
  LinearFill,
  space,
  u,
} from '@dcl/ui-native';
import { mockArt } from '../discover/Thumb';
import type { LoadingProgress } from '../hud/types';
import { t } from '../i18n';
import { LoadingProgressRow } from './LoadingProgressRow';
import {
  LoadingPhase,
  randomTipIndex,
  Tip,
  TIP_ROTATE_MS,
  tipAt,
} from './loadingModel';
import { TipCard } from './TipCard';

export type CoverPlace = { title: string; creator?: string; image?: string };

const OVERLAY = [
  { offset: 0.202, color: colors.loadingOverlay },
  { offset: 1, color: colors.purple350, opacity: 0 },
];
// The frames' side padding (80 px) has no space variable.
const SIDE = u(40);
// The frames' Scene-Image: 1624×911 px, 12 px past each side, its bottom on the screen's.
const SCENE_BLEED = u(6);
const SCENE_RATIO = 911 / 1624;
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
  tip?: Tip;
  /** First tip of the rotation; a random one by default. */
  startTip?: number;
  onClose: () => void;
  onReload: () => void;
  onStartAnyway: () => void;
  onGone?: () => void;
}) {
  const insets = useSafeAreaInsets();
  const screen = useWindowDimensions();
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
  return (
    <Animated.View
      style={[styles.root, { opacity }]}
      pointerEvents={phase === 'finished' ? 'none' : 'auto'}
    >
      {place?.image ? (
        <View
          style={[
            styles.scene,
            {
              height: Math.max(
                (screen.width + 2 * SCENE_BLEED) * SCENE_RATIO,
                screen.height,
              ),
            },
          ]}
          pointerEvents="none"
        >
          {mockArt(place.image) ?? (
            <Image
              source={{ uri: place.image }}
              style={StyleSheet.absoluteFill}
              resizeMode="cover"
              blurRadius={u(1)}
            />
          )}
        </View>
      ) : null}
      <LinearFill stops={OVERLAY} angle={90} />

      <View
        style={[
          styles.content,
          {
            paddingTop: Math.max(insets.top, space['64']),
            paddingBottom: Math.max(insets.bottom, space['44']),
            paddingLeft: Math.max(insets.left, SIDE),
            paddingRight: Math.max(insets.right, SIDE),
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
                <AppText
                  variant="Loading/Title"
                  numberOfLines={2}
                  style={styles.title}
                >
                  {title}
                </AppText>
                {place?.creator ? (
                  <View style={styles.creator}>
                    <AppText variant="B1" style={styles.by}>
                      {t('LOADING_BY')}
                    </AppText>
                    <AppText
                      variant="B2"
                      numberOfLines={1}
                      style={styles.creatorName}
                    >
                      {place.creator}
                    </AppText>
                  </View>
                ) : null}
              </View>
            </View>
            <TipCard tip={tip ?? tipAt(tipIndex)} />
          </View>
        </View>
        <LoadingProgressRow progress={progress} />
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
  root: { ...StyleSheet.absoluteFill, backgroundColor: colors.purple350 },
  scene: {
    position: 'absolute',
    left: -SCENE_BLEED,
    right: -SCENE_BLEED,
    bottom: 0,
  },
  content: { flex: 1, justifyContent: 'space-between' },
  upper: { gap: space.lg },
  closeRow: { alignItems: 'flex-end' },
  column: { width: u(300), gap: space['56'] },
  info: { gap: space.lg },
  infoPlace: { gap: space.sm },
  title: {
    color: colors.loadingTitle,
    textShadowColor: colors.black10,
    textShadowOffset: { width: 0, height: u(1) },
    textShadowRadius: u(2.5),
  },
  creator: { flexDirection: 'row', gap: space['2xs'] },
  by: { color: colors.lavenderLight },
  creatorName: { flexShrink: 1 },
});
