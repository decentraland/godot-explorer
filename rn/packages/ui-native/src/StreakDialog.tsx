import {
  Image,
  ImageSourcePropType,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Alert } from './Alert';
import { AppText } from './AppText';
import { Button } from './Button';
import { RadialFill } from './Gradient';
import { Icon } from './Icon';
import { ModalSpecial } from './ModalSpecial';
import { StreakDayState, StreakPanel, StreakReward } from './Streak';
import { colors, fonts, radius, rewardTag, space } from './tokens';
import { u } from './scale';

const flame = require('../assets/streak-flame.png');

/** Item boxes on the 272 dp pedestal: one reward, or both with the final one behind and larger. */
const ITEM = { left: u(64.5), top: u(52), width: u(149.35), height: u(113.8) };
const BOTH = [
  { left: u(46), top: u(69.5), width: u(109), height: u(83) },
  { left: u(99.5), top: u(53), width: u(130.5), height: u(99.5) },
];

export type StreakDialogButton = {
  label: string;
  tone: 'primary' | 'secondary' | 'claim';
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
};

/** The "Exclusive reward" tag on the pedestal: gold pill, gift and Extra Bold label. */
export function RewardTag({ label }: { label: string }) {
  return (
    <View style={styles.tag}>
      <View style={styles.tagFill}>
        <RadialFill stops={rewardTag.fill} />
      </View>
      <View style={styles.tagIcon}>
        <Icon name="gift" size={12.78} />
      </View>
      <AppText style={styles.tagLabel}>{label}</AppText>
    </View>
  );
}

/**
 * The 7-day streak modal (7-Day-Streak file, `Modal-Welcome` in every state frame) on `Modal/Special`
 * `Type=Custom`: the flame over the top edge, title and body, the reward on `Streak/Reward` with its
 * tag, `Streak/Panel`, the footer (or the claim error in its place) and one `Button/Primary` or
 * `Secondary`. `body` may carry `{highlight}`, drawn Bold in Lavender Light; `lead` is a Bold line
 * above it. With `continueLabel` the claim is done: a tap anywhere closes and the label shows under it.
 */
export function StreakDialog({
  visible,
  title,
  body,
  highlight,
  lead,
  rewards,
  rewardClaimed,
  tag,
  days,
  completed,
  footer,
  footerNote,
  error,
  button,
  continueLabel,
  onRequestClose,
}: {
  visible: boolean;
  title: string;
  body?: string;
  highlight?: string;
  lead?: string;
  /** The item art: one, or the checkpoint and the final reward. */
  rewards: ImageSourcePropType[];
  rewardClaimed: boolean;
  tag: string;
  days: StreakDayState[];
  completed: boolean;
  footer: string;
  /** Bold line under the footer (a guest still has to finish their account). */
  footerNote?: string;
  error?: { lead: string; message: string };
  button: StreakDialogButton;
  continueLabel?: string;
  onRequestClose: () => void;
}) {
  const items = rewards.length > 1 ? BOTH : [ITEM];
  return (
    <ModalSpecial
      type="custom"
      visible={visible}
      onRequestClose={onRequestClose}
      above={<Image source={flame} style={styles.flame} />}
      below={
        continueLabel ? (
          <AppText style={styles.continue}>{continueLabel}</AppText>
        ) : null
      }
    >
      <View style={styles.reward} pointerEvents="none">
        <StreakReward
          state={rewardClaimed ? 'claimed' : 'default'}
          size={u(272)}
        />
        {rewards
          .map((source, i) => ({ source, box: items[i] }))
          .reverse()
          .map(({ source, box }) => (
            <Image
              key={box.left}
              source={source}
              resizeMode="contain"
              style={[styles.item, box]}
            />
          ))}
        <View style={styles.tagRow}>
          <RewardTag label={tag} />
        </View>
      </View>
      <View
        style={[styles.bottom, footerNote ? styles.bottomTight : null]}
        pointerEvents="box-none"
      >
        <View style={styles.status}>
          <StreakPanel
            days={days}
            state={completed ? 'completed' : 'default'}
            width={u(280)}
          />
          {error ? (
            <Alert lead={error.lead} message={error.message} />
          ) : (
            <AppText variant="B3" style={styles.footer}>
              {footer}
              {footerNote ? (
                <Text style={styles.footerNote}>{`\n${footerNote}`}</Text>
              ) : null}
            </AppText>
          )}
        </View>
        <Button
          fullWidth
          label={button.label}
          tone={button.tone}
          loading={button.loading}
          disabled={button.disabled}
          onPress={button.onPress}
        />
      </View>
      <View style={styles.text} pointerEvents="none">
        <AppText style={styles.title} textBreakStrategy="balanced">
          {title}
        </AppText>
        {body ? (
          <AppText
            variant="B1"
            style={styles.body}
            textBreakStrategy="balanced"
          >
            {lead ? <Text style={styles.bold}>{`${lead}\n`}</Text> : null}
            {body.split(/(\{highlight\})/).map((part, i) =>
              part === '{highlight}' ? (
                <Text key={i} style={styles.highlight}>
                  {highlight}
                </Text>
              ) : (
                part
              ),
            )}
          </AppText>
        ) : null}
      </View>
      {continueLabel ? (
        <Pressable
          accessibilityLabel={continueLabel}
          style={StyleSheet.absoluteFill}
          onPress={onRequestClose}
        />
      ) : null}
    </ModalSpecial>
  );
}

const styles = StyleSheet.create({
  /** The export keeps the glow around the 85 dp flame (9 dp left, 5 above, 17 below): the margins
   * put the flame's own centre on the card's edge. */
  flame: {
    width: u(104.67),
    height: u(107),
    marginLeft: u(1.67),
    marginTop: u(12),
  },
  reward: { position: 'absolute', top: u(84.5), left: u(20) },
  item: { position: 'absolute' },
  tagRow: {
    position: 'absolute',
    top: u(180),
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  tag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space['3xs'],
    paddingVertical: space['2xs'],
    paddingHorizontal: space['20'],
    borderRadius: radius.pill,
    boxShadow: [
      {
        offsetX: 0,
        offsetY: 0,
        blurRadius: u(4),
        color: rewardTag.outerGlow,
      },
      {
        inset: true,
        offsetX: 0,
        offsetY: 0,
        blurRadius: u(4.5),
        color: rewardTag.innerGlow,
      },
    ],
  },
  tagFill: {
    ...StyleSheet.absoluteFill,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  tagIcon: { height: u(12), justifyContent: 'center' },
  tagLabel: {
    fontFamily: fonts.extrabold,
    fontSize: u(8),
    lineHeight: u(9.6),
    color: colors.purple450,
    textTransform: 'uppercase',
  },
  bottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    gap: space['44'],
    paddingHorizontal: space.xl,
    paddingBottom: space['40'],
  },
  bottomTight: { gap: space.lg },
  status: { gap: space.lg },
  footer: { color: colors.pearl, textAlign: 'center' },
  footerNote: { fontFamily: fonts.bold },
  text: {
    position: 'absolute',
    top: u(45.5),
    left: space.xl,
    right: space.xl,
    alignItems: 'center',
    gap: space.xs,
  },
  title: {
    fontFamily: fonts.black,
    fontSize: u(21),
    lineHeight: u(29),
    color: colors.white,
    textAlign: 'center',
  },
  body: { width: u(257), color: colors.snow, textAlign: 'center' },
  highlight: { fontFamily: fonts.bold, color: colors.lavenderLight },
  bold: { fontFamily: fonts.bold },
  continue: {
    fontFamily: fonts.medium,
    fontSize: u(15),
    color: colors.snow,
    textShadowColor: colors.black50,
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: u(4.5),
  },
});
