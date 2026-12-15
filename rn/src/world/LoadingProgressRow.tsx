import { StyleSheet, View } from 'react-native';
import { AppText, LoaderBar, space } from '@dcl/ui-native';
import { t } from '../i18n';
import type { LoadingProgress } from '../hud/types';
import { percentLabel, progressLabel, progressValue } from './loadingModel';

/** "N/M resources at X mb/s", the percent, and the `Loader/Bar` under them. */
export function LoadingProgressRow({
  progress,
}: {
  progress: LoadingProgress;
}) {
  return (
    <View style={styles.root}>
      <View style={styles.labels}>
        <AppText variant="Caption3">
          {t('LOADING_PROGRESS', progressLabel(progress))}
        </AppText>
        <AppText variant="H6">{percentLabel(progress.percent)}</AppText>
      </View>
      <LoaderBar progress={progressValue(progress.percent)} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: space.xs },
  labels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
});
