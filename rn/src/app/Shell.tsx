import { StyleSheet, View } from 'react-native';
import { TutorialLayer } from '../ftue/TutorialLayer';
import { WorldScreen } from '../world/WorldScreen';
import { HomeTabs } from './HomeTabs';
import { useNav } from './NavProvider';
import { visibleRoutes } from './navReducer';
import { getScreen } from './registry';
import type { Place } from '../discover/api';
import { behindSheet, SHEET_ROUTES } from '../discover/SheetShell';
import { useAddEmailOpen } from '../addEmail/store';
import { useStreakOpen } from '../streak/store';
import { useWorldCovered } from '../platform/PortraitOverWorld';

/** Renders the route stack: tab shell at the root, sheets above it, the world replacing both. */
export function Shell({
  locale,
  onJumpIn,
  onLeave,
}: {
  locale: string;
  onJumpIn: (place: Place) => void;
  onLeave: () => void;
}) {
  const { state } = useNav();
  const routes = visibleRoutes(state);
  const inWorld = routes[0].name === 'world';
  const Drawer = getScreen('worldDrawer');
  // The add-email dialogs blur what they cover, as a sheet does.
  const flowOpen = useAddEmailOpen() !== null;
  const streakOpen = useStreakOpen() !== null;
  // A portrait flow over the world: the pages above it and the tutorial wait, mounted.
  const away = useWorldCovered() ? styles.away : null;

  return (
    <View style={styles.fill} pointerEvents={inWorld ? 'box-none' : 'auto'}>
      {routes.map((route, i) => {
        // Remounting drops world chat and orientation, or the open Settings section.
        const keepMounted =
          route.name === 'world' ||
          route.name === 'settings' ||
          (route.name === 'home' && state.tab === 'settings');
        const key = keepMounted
          ? `${i}:${route.name}`
          : `${i}:${route.name}:${locale}`;
        if (route.name === 'home') {
          const covered =
            flowOpen ||
            streakOpen ||
            SHEET_ROUTES.includes(routes[i + 1]?.name ?? '');
          return (
            <View
              key={key}
              style={[styles.fill, covered && behindSheet]}
              pointerEvents="box-none"
            >
              <HomeTabs onJumpIn={onJumpIn} />
            </View>
          );
        }
        if (route.name === 'world') {
          return (
            <View key={key} style={styles.fill} pointerEvents="box-none">
              <WorldScreen place={route.params.place} onLeave={onLeave} />
              {Drawer ? <Drawer params={undefined as never} /> : null}
              <View style={[styles.fill, away]} pointerEvents="box-none">
                <TutorialLayer />
              </View>
            </View>
          );
        }
        const Screen = getScreen(route.name);
        return Screen ? (
          <View key={key} style={[styles.fill, away]} pointerEvents="box-none">
            <Screen params={route.params as never} />
          </View>
        ) : null;
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: StyleSheet.absoluteFill,
  away: { display: 'none' },
});
