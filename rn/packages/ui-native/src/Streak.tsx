import { Image, StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { colors, rarityColors, space } from './tokens';
import { u } from './scale';

/** The art of each slot, exported from Figma with its glow, and where it sits around the 46px
 * slot: `[x, y, width, height]` in Figma px. */
const art = {
  empty: [require('../assets/streak-day-empty.png'), 0, 0, 46, 46.5],
  current: [require('../assets/streak-day-current.png'), -8.08, -8, 62, 62],
  completed: [
    require('../assets/streak-day-completed.png'),
    -7.69,
    -7.75,
    62,
    62,
  ],
  'empty-reward': [
    require('../assets/streak-day-empty-reward.png'),
    -16,
    -16.25,
    78.25,
    78.25,
  ],
  'current-reward': [
    require('../assets/streak-day-current-reward.png'),
    -16,
    -16.25,
    78.25,
    78.25,
  ],
  'current-completed': [
    require('../assets/streak-day-current-completed.png'),
    -30.86,
    -44,
    108.5,
    163.5,
  ],
  claimed: [
    require('../assets/streak-day-claimed.png'),
    -11,
    -11.25,
    68.25,
    68.25,
  ],
  'completed-claimed': [
    require('../assets/streak-day-completed-claimed.png'),
    -7.69,
    -7.75,
    62,
    62,
  ],
} as const;

export type StreakDayState =
  | { reward?: false; state: 'empty' | 'current' | 'completed' }
  | {
      reward: true;
      state:
        | 'empty'
        | 'current'
        | 'current-completed'
        | 'claimed'
        | 'completed-claimed';
    };

export type StreakDayProps = StreakDayState & {
  day: number;
  /** Overrides the label colour; the completed panel draws every day in rare-light. */
  labelColor?: string;
};

function labelColor({ reward, state }: StreakDayState): string {
  if (!reward) return colors.snow;
  if (state === 'current-completed') return rarityColors.legendary.light;
  if (state === 'claimed' || state === 'completed-claimed')
    return rarityColors.rare.light;
  return colors.yellow;
}

/** One day of the 7-day streak: its slot and the "D1" label.
 * Figma Streak/Day: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=1376-3515
 */
export function StreakDay(props: StreakDayProps) {
  const key =
    props.reward && (props.state === 'empty' || props.state === 'current')
      ? (`${props.state}-reward` as const)
      : props.state;
  const [source, x, y, w, h] = art[key];
  const color = props.labelColor ?? labelColor(props);
  return (
    <View style={styles.day}>
      <View style={styles.slot}>
        <Image
          source={source}
          style={[
            styles.art,
            {
              left: u(x / 2),
              top: u(y / 2),
              width: u(w / 2),
              height: u(h / 2),
            },
          ]}
        />
      </View>
      <AppText variant="Detail/Creator" style={[styles.label, { color }]}>
        D
        <AppText variant="Title/Card" style={{ color }}>
          {props.day}
        </AppText>
      </AppText>
    </View>
  );
}

const panels = {
  default: require('../assets/streak-panel.png'),
  completed: require('../assets/streak-panel-completed.png'),
};

/** The 7-day streak bar; day numbers follow the array order. `completed` is the green panel of a
 * finished week, with every day label in rare-light.
 * Figma Streak/Panel: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=1448-297
 */
export function StreakPanel({
  days,
  state = 'default',
}: {
  days: StreakDayState[];
  state?: keyof typeof panels;
}) {
  const dayColor = state === 'completed' ? rarityColors.rare.light : undefined;
  return (
    <View style={styles.panel}>
      <Image source={panels[state]} style={styles.panelArt} />
      {days.map((d, i) => (
        <StreakDay key={i} {...d} day={i + 1} labelColor={dayColor} />
      ))}
    </View>
  );
}

const rewards = {
  default: require('../assets/streak-reward-default.jpg'),
  claimed: require('../assets/streak-reward-claimed.jpg'),
};

/** The streak reward pedestal: violet before claiming, green after.
 * Figma Streak/Reward: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=1382-64
 */
export function StreakReward({
  state = 'default',
  size = u(272.38),
}: {
  state?: keyof typeof rewards;
  /** Side of the square, in dp. */
  size?: number;
}) {
  return (
    <Image source={rewards[state]} style={{ width: size, height: size }} />
  );
}

const styles = StyleSheet.create({
  day: { width: u(23), alignItems: 'center', gap: space['10'] },
  slot: { width: u(23), height: u(23) },
  art: { position: 'absolute' },
  label: { textAlign: 'center' },
  panel: {
    width: u(312),
    height: u(74.5),
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: space.xl,
    paddingHorizontal: space['30'],
    paddingBottom: space['30'],
  },
  panelArt: {
    position: 'absolute',
    left: u(-9),
    top: u(-5),
    width: u(330),
    height: u(92.5),
  },
});
