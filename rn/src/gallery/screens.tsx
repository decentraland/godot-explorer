// Previews of the screens that exist today. Feature packages add their own from their dir with
// `registerPreview(manifestId, ...)` and one import line here.
import '../addEmail/gallery';
import '../backpack/gallery';
import '../discover/gallery';
import '../flow/gallery';
import '../ftue/gallery';
import { AccountHome, AuthBrowserOpen } from '../flow/screens';
import '../hud/gallery';
import '../menu/gallery';
import '../profile/gallery';
import '../profile/playerGallery';
import '../settings/gallery';
import '../streak/gallery';
import { StyleSheet, View } from 'react-native';
import {
  AppText,
  BottomNav,
  colors,
  Menu,
  space,
  type RailKey,
} from '@dcl/ui-native';
import './dsButtons';
import './dsCards';
import './dsAdditions';
import { registerPreview } from './registry';

const noop = () => {};

registerPreview('extra/flow-account', {
  title: 'Flow: account',
  orientation: 'portrait',
  render: () => <AccountHome onGuest={noop} onSignIn={noop} />,
});
registerPreview('extra/flow-wait', {
  title: 'Flow: wait',
  orientation: 'portrait',
  render: () => <AuthBrowserOpen onCancel={noop} />,
});
registerPreview('extra/nav-bar', {
  title: 'NavBar: portrait bar',
  orientation: 'portrait',
  render: () => (
    <View style={styles.navBar}>
      <BottomNav
        active="settings"
        badges={{ explore: true }}
        bottomInset={0}
        onChange={noop}
      />
    </View>
  ),
});
// The bar on a phone: the system inset fills Figma's room under the items, so it stays 90 dp tall.
registerPreview('extra/nav-bar-insets', {
  title: 'NavBar: portrait bar over safe-area insets 0, 24 and 34',
  orientation: 'portrait',
  render: () => (
    <View style={styles.navInsets}>
      {[
        { inset: 0, label: 'Inset 0' },
        { inset: 24, label: 'Inset 24: Android gesture bar' },
        { inset: 34, label: 'Inset 34: iPhone home indicator' },
      ].map(({ inset, label }) => (
        <View key={inset}>
          <AppText style={styles.navInsetLabel}>{label}</AppText>
          <BottomNav active="explore" bottomInset={inset} onChange={noop} />
        </View>
      ))}
    </View>
  ),
});
registerPreview('extra/menu', {
  title: 'Menu: floating context menu',
  orientation: 'portrait',
  render: () => (
    <View style={styles.menu}>
      <Menu
        items={[
          { key: 'a', label: 'Text', icon: 'location' },
          { key: 'b', label: 'Text', icon: 'location', selected: true },
          { key: 'c', label: 'Text', icon: 'location', check: true },
        ]}
        onSelect={noop}
      />
    </View>
  ),
});
registerPreview('extra/nav-rail', {
  title: 'NavBar: landscape rail',
  orientation: 'landscape',
  render: () => (
    <View style={styles.navRail}>
      <BottomNav
        landscape
        active="backpack"
        badges={{ explore: true }}
        onChange={noop}
      />
    </View>
  ),
});
registerPreview('extra/nav-rail-exit', {
  title: 'NavBar: landscape rail with Exit (1765:13425)',
  orientation: 'landscape',
  render: () => (
    <View style={styles.navRail}>
      <BottomNav<RailKey>
        landscape
        active="explore"
        items={['explore', 'social', 'alerts', 'backpack', 'settings', 'exit']}
        onChange={noop}
      />
    </View>
  ),
});

const styles = StyleSheet.create({
  navInsets: {
    flex: 1,
    justifyContent: 'flex-end',
    gap: space.xl,
    backgroundColor: colors.modal,
  },
  navInsetLabel: { color: colors.snow, paddingHorizontal: space.xl },
  navBar: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: colors.modal,
  },
  navRail: { flex: 1, flexDirection: 'row', backgroundColor: colors.modal },
  menu: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.modal,
  },
});
