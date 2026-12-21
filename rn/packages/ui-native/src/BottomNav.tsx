import {
  Pressable,
  StyleProp,
  StyleSheet,
  View,
  ViewStyle,
} from 'react-native';
import Svg, {
  Defs,
  Ellipse,
  LinearGradient,
  RadialGradient,
  Rect,
  Stop,
} from 'react-native-svg';
import { Icon, IconName } from './Icon';
import { NavProfile } from './NavProfile';
import { NotificationBadge } from './NotificationBadge';
import { alpha, colors, layout, space } from './tokens';
import { u } from './scale';

export type NavKey = 'explore' | 'backpack' | 'settings' | 'profile';
/** The landscape rail also has Social, Alerts and Exit (an action: it is never the active one). */
export type RailKey = NavKey | 'social' | 'alerts' | 'exit';

const ICONS: Record<RailKey, { idle: IconName; active: IconName }> = {
  explore: { idle: 'navExplore', active: 'navExploreActive' },
  social: { idle: 'navSocial', active: 'navSocialActive' },
  alerts: { idle: 'navAlerts', active: 'navAlertsActive' },
  backpack: { idle: 'navBackpack', active: 'navBackpackActive' },
  settings: { idle: 'navSettings', active: 'navSettingsActive' },
  profile: { idle: 'navProfile', active: 'navProfileActive' },
  exit: { idle: 'navLeave', active: 'navLeaveActive' },
};

const ORDER: NavKey[] = ['explore', 'backpack', 'settings', 'profile'];

const ITEM_PORTRAIT = u(41);
const RAIL_WIDTH = u(50);
/** Bar top edge to below the items; the rail box spans the item plus the Figma overhang. */
const INDICATOR_BAR_HEIGHT = u(77);
const INDICATOR_RAIL_HEIGHT = u(40.5);

/** Figma "Selected indicator": a blurred lavender ellipse centred 4.5px outside the bar edge (Portrait
 * 56×103 on the top edge, Landscape 75×42 on the rail's inner edge; blur 10, 60%, fading into the
 * bar) under a 2px `#E8B9FF` line whose ends fade out. The blur is a radial falloff over the
 * blurred extent: react-native-svg's Android blur is capped at 25 device px. Clipped like the frame. */
function SelectedIndicator({ landscape }: { landscape: boolean }) {
  const w = landscape ? RAIL_WIDTH : ITEM_PORTRAIT;
  const h = landscape ? INDICATOR_RAIL_HEIGHT : INDICATOR_BAR_HEIGHT;
  const cx = landscape ? w + u(2.25) : w / 2;
  const cy = landscape ? h / 2 : -u(2.25);
  const rx = landscape ? u(24) : u(20.5);
  const ry = landscape ? u(18) : u(24);
  const line = landscape ? u(34) : u(37);
  return (
    <Svg width={w} height={h} pointerEvents="none">
      <Defs>
        {/* Relative to the ellipse, not in user space: Android scales an elliptical gradient about
            the origin, so an absolute `cy` would land at `cy * ry / rx`. */}
        <RadialGradient
          id="navGlow"
          cx="50%"
          cy="50%"
          fx="50%"
          fy="50%"
          rx="50%"
          ry="50%"
        >
          <Stop offset={0} stopColor={colors.orchid} stopOpacity={0.6} />
          <Stop offset={0.35} stopColor={colors.orchid} stopOpacity={0.35} />
          <Stop offset={0.65} stopColor="#B07BD0" stopOpacity={0.12} />
          <Stop offset={1} stopColor={alpha['mauve-0']} stopOpacity={0} />
        </RadialGradient>
        <LinearGradient
          id="navLine"
          x1={0}
          y1={0}
          x2={landscape ? 0 : 1}
          y2={landscape ? 1 : 0}
        >
          <Stop
            offset={0.096}
            stopColor={colors.lavenderLight}
            stopOpacity={0}
          />
          <Stop offset={0.495} stopColor={colors.lavenderLight} />
          <Stop
            offset={0.899}
            stopColor={colors.lavenderLight}
            stopOpacity={0}
          />
        </LinearGradient>
      </Defs>
      <Ellipse cx={cx} cy={cy} rx={rx} ry={ry} fill="url(#navGlow)" />
      <Rect
        x={landscape ? w - u(1) : (w - line) / 2}
        y={landscape ? (h - line) / 2 : 0}
        width={landscape ? u(1) : line}
        height={landscape ? line : u(1)}
        fill="url(#navLine)"
      />
    </Svg>
  );
}

/** Figma `NavBar` (`NavBar/Item` × 4): the active destination shows the gradient `Icon/NavBar` plus
 * the "Selected indicator" glow on the bar edge. Portrait is the bottom bar; `landscape` is the
 * 100px left rail.
 * Figma NavBar: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=635-211
 * Figma NavBar/Item: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=635-107
 */
export function BottomNav<K extends RailKey = NavKey>({
  active,
  bottomInset = 0,
  badges,
  landscape = false,
  items = ORDER as NoInfer<K>[],
  labels,
  style,
  profilePicture,
  onChange,
}: {
  active: NoInfer<K>;
  bottomInset?: number;
  /** Destinations carrying a `Badge/Notification` dot. */
  badges?: Partial<Record<NoInfer<K>, boolean>>;
  landscape?: boolean;
  /** The destinations, in order. The portrait bar has four; the landscape rail can add Social,
   * Alerts and Exit (Figma NavBar Landscape). */
  items?: NoInfer<K>[];
  /** Accessibility label per destination; the key by default. */
  labels?: Partial<Record<NoInfer<K>, string>>;
  /** For the container, e.g. the height the landscape rail spreads its items over. */
  style?: StyleProp<ViewStyle>;
  /** The user's face snapshot, shown in the Profile item's disc. */
  profilePicture?: string;
  onChange: (key: K) => void;
}) {
  const size = landscape ? 32 : 41;
  return (
    <View
      style={[
        landscape
          ? styles.rail
          : [styles.bar, { paddingBottom: Math.max(space['40'], bottomInset) }],
        style,
      ]}
    >
      {items.map(key => {
        const selected = key === active;
        return (
          <Pressable
            key={key}
            accessibilityRole="tab"
            accessibilityLabel={labels?.[key] ?? key}
            accessibilityState={{ selected }}
            hitSlop={u(8)}
            onPress={() => onChange(key)}
            style={{ width: u(size), height: u(size) }}
          >
            {selected && (
              <View
                style={[
                  styles.indicator,
                  landscape ? styles.indicatorRail : styles.indicatorBar,
                ]}
              >
                <SelectedIndicator landscape={landscape} />
              </View>
            )}
            {key === 'profile' ? (
              <NavProfile
                size={size}
                selected={selected}
                picture={profilePicture}
              />
            ) : (
              <Icon
                name={selected ? ICONS[key].active : ICONS[key].idle}
                size={size}
              />
            )}
            {badges?.[key] && <NotificationBadge style={styles.badge} />}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  // Figma's bar is a fixed 90 dp, the system area included: the safe-area inset (home indicator,
  // gesture bar) fills the room under the items instead of adding to it.
  bar: {
    minHeight: layout.navHeight,
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'center',
    gap: space['56'],
    paddingTop: space.xl,
    paddingHorizontal: space['64'],
    backgroundColor: colors.navbar,
    boxShadow: [
      { offsetX: 0, offsetY: -u(2), blurRadius: u(2), color: colors.black25 },
    ],
  },
  rail: {
    width: u(50),
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space['40'],
    paddingVertical: space['40'],
    backgroundColor: colors.navbar,
  },
  indicator: { position: 'absolute', overflow: 'hidden' },
  indicatorBar: {
    left: 0,
    top: -space.xl,
    width: ITEM_PORTRAIT,
    height: INDICATOR_BAR_HEIGHT,
  },
  indicatorRail: {
    left: -u(9),
    top: -u(4.6),
    width: RAIL_WIDTH,
    height: INDICATOR_RAIL_HEIGHT,
  },
  badge: { position: 'absolute', top: 0, right: 0 },
});
