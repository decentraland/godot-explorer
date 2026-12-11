import { Image, Modal, Pressable, StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { GLOW_BOTTOM, GLOW_TOP } from './Dialog';
import { RadialFill } from './Gradient';
import { color, colors, radius, space } from './tokens';
import { u } from './scale';

const rays = require('../assets/claim-rays.webp');
const coin = require('../assets/credits-coin.png');

/** Credits purchase confirmation over `Modal/Scrim`, on the `Modal/Claim` surface: title, coin with
 * the Claim rays behind it and the amount. A tap anywhere closes it; `continueLabel` is the
 * "Tap to continue" line under the card.
 * Figma Modal/CreditsPurchase: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=1315-523
 */
export function CreditsPurchaseDialog({
  visible,
  title,
  amount,
  continueLabel,
  onRequestClose,
}: {
  visible: boolean;
  title: string;
  /** e.g. "Credits x10". */
  amount: string;
  continueLabel?: string;
  onRequestClose: () => void;
}) {
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      supportedOrientations={['portrait', 'landscape']}
      onRequestClose={onRequestClose}
    >
      <Pressable
        accessibilityLabel={continueLabel ?? title}
        style={styles.scrim}
        onPress={onRequestClose}
      >
        <View style={styles.column}>
          <View style={styles.card} accessibilityViewIsModal>
            <View style={styles.clip}>
              <RadialFill
                stops={GLOW_TOP}
                cx={1}
                cy={0}
                rxDp={u(126)}
                ryDp={u(125.68)}
              />
              <RadialFill
                stops={GLOW_BOTTOM}
                cx={0.5}
                cy={1.039}
                rxDp={u(205.92)}
                ryDp={u(92.6)}
              />
            </View>
            <AppText variant="Header/Title Landscape" style={styles.center}>
              {title}
            </AppText>
            <View style={styles.coin}>
              <Image source={rays} style={styles.rays} resizeMode="contain" />
              <Image source={coin} style={styles.coinImage} />
            </View>
            <AppText variant="H3" style={styles.center}>
              {amount}
            </AppText>
          </View>
          {continueLabel !== undefined && (
            <AppText variant="H5">{continueLabel}</AppText>
          )}
        </View>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.black60,
  },
  column: { alignItems: 'center', gap: space['18'] },
  card: {
    width: u(312),
    paddingTop: space['64'],
    paddingHorizontal: space['56'],
    paddingBottom: space['60'],
    gap: space.lg,
    alignItems: 'center',
    borderRadius: radius.xl,
    backgroundColor: color.surface.modal,
  },
  clip: {
    ...StyleSheet.absoluteFill,
    borderRadius: radius.xl,
    overflow: 'hidden',
  },
  center: { textAlign: 'center' },
  coin: { alignItems: 'center', justifyContent: 'center' },
  /** Same art and size as `ClaimDialog`'s rays (the `_Modal/RaysParticles` node plus its blur margin). */
  rays: { position: 'absolute', width: u(313.66), height: u(310.6) },
  coinImage: { width: u(133.5), height: u(126) },
});
