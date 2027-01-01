import { StyleSheet, View } from 'react-native';
import { colors, radius, Skeleton, space, u } from '@dcl/ui-native';
import { t } from '../i18n';

/** Placeholder for the name, address, button and About rows while the profile loads. */
export function ProfileSkeleton({ player = false }: { player?: boolean }) {
  if (player)
    return (
      <View accessibilityLabel={t('APP_LOADING_PROFILE')}>
        <View style={styles.playerHeader}>
          <View style={styles.playerName}>
            <Skeleton width={u(160)} height={20} />
            <Skeleton width={u(42)} height={20} />
          </View>
          <View style={styles.buttons}>
            <Skeleton width={u(115)} height={27} radius={4} />
            <Skeleton width={u(27)} height={27} radius={4} />
          </View>
        </View>
        <View style={styles.playerTabs}>
          <Skeleton width={u(76.5)} height={25} />
          <Skeleton width={u(76.5)} height={25} />
        </View>
        <View style={[styles.panel, styles.playerHeader]}>
          {[0, 1, 2, 3, 4, 5].map(i => (
            <Skeleton key={i} width={u(50)} height={50} radius={4} />
          ))}
        </View>
        <View style={styles.panel}>
          <Skeleton width={u(80)} height={14} />
          <Skeleton
            width={u(76.5)}
            height={12}
            style={{ marginTop: space.lg }}
          />
          <Skeleton width="100%" height={12} />
          <Skeleton width="100%" height={12} />
          <Skeleton width={u(240)} height={12} />
          <Skeleton
            width={u(76.5)}
            height={12}
            style={{ marginTop: space.lg }}
          />
          <View style={styles.playerTabs}>
            {[0, 1, 2, 3, 4].map(i => (
              <Skeleton key={i} width={u(75)} height={121} radius={4} />
            ))}
          </View>
        </View>
      </View>
    );
  return (
    <View accessibilityLabel={t('APP_LOADING_PROFILE')}>
      <Skeleton width="60%" height={26} radius={6} />
      <Skeleton width="38%" height={16} style={{ marginTop: u(10) }} />
      <Skeleton width="100%" height={48} style={{ marginTop: u(26) }} />
      <Skeleton width="30%" height={14} style={{ marginTop: u(30) }} />
      <Skeleton width="100%" height={52} style={{ marginTop: u(10) }} />
      {[0, 1, 2].map(i => (
        <View key={i} style={styles.row}>
          <Skeleton width="45%" height={30} />
          <Skeleton width="45%" height={30} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  playerName: { flexDirection: 'row', gap: u(18.5) },
  buttons: { flexDirection: 'row', gap: space.md },
  playerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  playerTabs: { flexDirection: 'row', gap: space['44'], marginTop: space.lg },
  panel: {
    overflow: 'hidden',
    gap: space.xs,
    marginTop: space['20'],
    backgroundColor: colors.black20,
    borderRadius: radius.lg,
    paddingVertical: space.lg,
    paddingHorizontal: space.xl,
  },
  row: { flexDirection: 'row', marginTop: u(16), gap: u(24) },
});
