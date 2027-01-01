import { ReactNode, useEffect, useLayoutEffect, useState } from 'react';
import {
  Dimensions,
  Keyboard,
  KeyboardEvent,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { AppText } from './AppText';
import { RadialFill } from './Gradient';
import { Icon } from './Icon';
import { Button, ButtonTone } from './Button';
import { Scrim } from './Scrim';
import { colors, fonts, space } from './tokens';
import { u } from './scale';
import { MODAL_ORIENTATIONS } from './modalOrientations';
import { t } from './i18n';

export type DialogButton = {
  label: string;
  onPress: () => void;
  tone?: ButtonTone;
  disabled?: boolean;
  loading?: boolean;
};

/** The `Icon/Modal` illustration shown on top of the card. */
export type DialogIcon =
  | 'alert'
  | 'banned'
  | 'block'
  | 'bug'
  | 'connection'
  | 'password'
  | 'report'
  | 'success';

const MODAL_ICON = {
  alert: 'modalAlert',
  banned: 'modalBanned',
  block: 'modalBlock',
  bug: 'modalBug',
  connection: 'modalConnection',
  password: 'modalPassword',
  report: 'modalReport',
  success: 'modalSuccess',
} as const;

/** `surface/modal-glow`: two Mythic radial gradients in the card fill, one on the top-right
 * corner (242×173 portrait, 210×190 landscape) and one under the bottom edge (395×127 portrait,
 * 475×140 landscape), with Figma's eased six-stop falloff. */
const FALLOFF = [1, 0.669, 0.399, 0.192, 0.055, 0];
const glow = (peak: number) =>
  FALLOFF.map((factor, i) => ({
    offset: i / (FALLOFF.length - 1),
    color: colors.mythic,
    opacity: peak * factor,
  }));
export const GLOW_TOP = glow(0.6);
export const GLOW_BOTTOM = glow(0.62);
/** Room a scrolling card keeps above and below it: the status bar and the icon over its edge. */
const SCROLL_MARGIN = u(60);
/** A short card's top sits at 35% of the screen (560 of 1600 in every frame that draws one); a
 * card too tall for that is centred, and landscape always centres. */
const TOP_MAX = 0.35;

/** The lift the keyboard last gave and the window width it was measured at. */
let lastLift: { width: number; lift: number } | null = null;

/** Height of the on-screen keyboard while `active`, so the card can stay above it. iOS resizes the
 * keyboard on rotation without a new `keyboardDidShow`, so it also follows the frame and measures
 * from the keyboard's top at event time. A keyboard already up when this activates (an
 * autofocused field raises it before the effect runs) is read from `Keyboard.metrics()`.
 * With `expectKeyboard` (a card whose field takes the keyboard) the card starts at the last lift
 * seen for this window width, so it is drawn where it ends up instead of jumping when the keyboard
 * arrives. */
export function useKeyboardLift(
  active: boolean,
  expectKeyboard = false,
): number {
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    if (
      active &&
      expectKeyboard &&
      lastLift?.width === Dimensions.get('window').width
    ) {
      setHeight(lastLift.lift);
    }
  }, [active, expectKeyboard]);
  useEffect(() => {
    if (!active) {
      return;
    }
    const ios = Platform.OS === 'ios';
    const raise = (value: number) => {
      if (value > 0) {
        lastLift = { width: Dimensions.get('window').width, lift: value };
      }
      setHeight(value);
    };
    const lift = (e: Pick<KeyboardEvent, 'endCoordinates'>) =>
      ios
        ? Math.max(
            0,
            Dimensions.get('window').height - e.endCoordinates.screenY,
          )
        : e.endCoordinates.height;
    // react-native-web's `Keyboard` has no `metrics`.
    const visible =
      typeof Keyboard.metrics === 'function' ? Keyboard.metrics() : null;
    if (visible) {
      raise(lift({ endCoordinates: visible }));
    }
    const subs = [
      Keyboard.addListener('keyboardDidShow', e => raise(lift(e))),
      Keyboard.addListener('keyboardDidHide', () => setHeight(0)),
    ];
    if (ios) {
      subs.push(
        Keyboard.addListener('keyboardWillShow', e => raise(lift(e))),
        Keyboard.addListener('keyboardDidChangeFrame', e => raise(lift(e))),
      );
    }
    return () => {
      subs.forEach(sub => sub.remove());
      setHeight(0);
    };
  }, [active]);
  return height;
}

/** Figma `Modal/Dialog` over `Modal/Scrim`: Portrait card 600 wide, Landscape 720, `surface/modal`
 * with the glow, an optional `Icon/Modal` overlapping the top edge, and a CTA row where every
 * button fills an equal share. The scrim is the `strong` `Scrim` (the no-blur fallback); tapping it closes.
 * Figma Modal/Dialog: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=562-7666
 */
export function Dialog({
  visible,
  title,
  body,
  link,
  icon,
  buttons,
  onRequestClose,
  onShow,
  onDismiss,
  children,
  form = false,
  autoKeyboard = false,
  scrimColor = colors.black60,
  portraitBottomInset = 0,
  formGap,
}: {
  visible: boolean;
  title: string;
  body?: string;
  /** Figma `Link=True`: an underlined `text/link` line under the body (two lines at most). */
  link?: { label: string; onPress: () => void };
  icon?: DialogIcon;
  buttons: DialogButton[];
  onRequestClose: () => void;
  /** The Modal finished presenting (Android only raises a field's keyboard from here). */
  onShow?: () => void;
  /** The Modal finished dismissing (iOS only). */
  onDismiss?: () => void;
  children?: ReactNode;
  /** Figma `Form=True`: the `children` fields sit 24 px under the title, the card scrolls when the
   * keyboard leaves it less room, and while typing a tap outside the fields closes the keyboard, not the dialog. */
  form?: boolean;
  /** The card's field takes the keyboard when it shows: the card starts at the last lift seen
   * for this window width instead of jumping when the keyboard arrives. */
  autoKeyboard?: boolean;
  scrimColor?: string;
  /** Reserve space for a footer when centring the card above it. */
  portraitBottomInset?: number;
  /** Space between the title and form, in scaled units. */
  formGap?: number;
}) {
  const lift = useKeyboardLift(visible, autoKeyboard);
  const { width, height } = useWindowDimensions();
  const landscape = width > height;
  const typing = form && lift > 0;
  const above = landscape ? null : { maxHeight: (height - lift) * TOP_MAX };
  const content = (
    <View
      style={[
        styles.content,
        landscape && styles.contentLandscape,
        children !== undefined && styles.contentInput,
      ]}
    >
      <View
        style={[
          styles.content,
          landscape && styles.contentLandscape,
          form && styles.contentForm,
          formGap !== undefined && { gap: formGap },
        ]}
      >
        <View style={styles.text}>
          <AppText style={styles.title}>{title}</AppText>
          {(body || link) && (
            <View style={styles.bodyGroup}>
              {body && <AppText style={styles.body}>{body}</AppText>}
              {link && (
                <Pressable accessibilityRole="link" onPress={link.onPress}>
                  <AppText numberOfLines={2} style={styles.link}>
                    {link.label}
                  </AppText>
                </Pressable>
              )}
            </View>
          )}
        </View>
        {children}
      </View>
      {buttons.length > 0 && (
        <View style={[styles.buttons, landscape && styles.buttonsLandscape]}>
          {buttons.map(button => (
            <View key={button.label} style={styles.grow}>
              <Button
                label={button.label}
                tone={button.tone}
                disabled={button.disabled}
                loading={button.loading}
                fullWidth
                onPress={button.onPress}
              />
            </View>
          ))}
        </View>
      )}
    </View>
  );
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      supportedOrientations={MODAL_ORIENTATIONS}
      onRequestClose={onRequestClose}
      onShow={onShow}
      onDismiss={onDismiss}
    >
      <Scrim
        strong
        accessibilityLabel={t('APP_DISMISS_DIALOG')}
        onPress={typing ? Keyboard.dismiss : onRequestClose}
        style={[
          styles.scrim,
          {
            backgroundColor: scrimColor,
            paddingBottom: Math.max(lift, landscape ? 0 : portraitBottomInset),
          },
        ]}
      >
        <View style={[styles.space, above]} pointerEvents="none" />
        <View
          style={[
            styles.card,
            landscape ? styles.cardLandscape : styles.cardPortrait,
            form && { maxHeight: height - lift - 2 * SCROLL_MARGIN },
          ]}
          accessibilityViewIsModal
        >
          <View style={styles.clip}>
            <RadialFill
              stops={GLOW_TOP}
              cx={1}
              cy={0}
              rxDp={u(landscape ? 105 : 121)}
              ryDp={u(landscape ? 95 : 86.5)}
            />
            <RadialFill
              stops={GLOW_BOTTOM}
              cx={0.5}
              cy={1.04}
              rxDp={u(landscape ? 237.5 : 197.5)}
              ryDp={u(landscape ? 70 : 63.5)}
            />
          </View>
          {form ? (
            <ScrollView
              bounces={false}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {content}
            </ScrollView>
          ) : (
            content
          )}
          {icon && (
            <View style={styles.icon}>
              <Icon name={MODAL_ICON[icon]} size={45} />
            </View>
          )}
        </View>
        <View style={styles.space} pointerEvents="none" />
      </Scrim>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { alignItems: 'center' },
  space: { flex: 1 },
  card: {
    borderRadius: u(8),
    backgroundColor: colors.modal,
  },
  cardPortrait: {
    width: u(300),
    paddingTop: u(32),
    paddingBottom: u(30),
    paddingHorizontal: u(28),
  },
  cardLandscape: {
    width: u(360),
    paddingTop: u(27),
    paddingBottom: u(24),
    paddingHorizontal: u(27),
  },
  clip: {
    ...StyleSheet.absoluteFill,
    borderRadius: u(8),
    overflow: 'hidden',
  },
  content: { gap: u(27) },
  contentLandscape: { gap: u(24) },
  /** Figma `Input=True` / `Form=True`: the text and fields sit 40 px above the CTAs. */
  contentInput: { gap: u(20) },
  contentForm: { gap: space.lg },
  text: { gap: u(8) },
  title: {
    fontFamily: fonts.bold,
    fontSize: u(19),
    // The font's own line: a line as short as the size clips the descenders on Android.
    lineHeight: u(23),
    color: colors.snow,
    textAlign: 'center',
  },
  body: {
    fontSize: u(13),
    lineHeight: u(18),
    color: colors.snow,
    textAlign: 'center',
  },
  bodyGroup: { gap: u(5) },
  link: {
    fontSize: u(10),
    color: colors.link,
    textAlign: 'center',
    textDecorationLine: 'underline',
  },
  buttons: { flexDirection: 'row', alignItems: 'center', gap: u(16) },
  buttonsLandscape: { gap: u(20) },
  /** The buttons share the row in equal parts. */
  grow: { flex: 1 },
  icon: {
    position: 'absolute',
    top: -u(22.5),
    left: 0,
    right: 0,
    alignItems: 'center',
  },
});
