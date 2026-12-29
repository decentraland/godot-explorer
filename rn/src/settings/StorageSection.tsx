import { StyleSheet, View } from 'react-native';
import {
  AppText,
  Button,
  colors,
  Dropdown,
  ProgressBar,
  space,
} from '@dcl/ui-native';
import { t } from '../i18n';
import {
  cacheFraction,
  formatCacheSize,
  formatMaxCache,
  useSplitLayout,
} from './format';
import { CACHE_SIZES_GB } from './keys';
import { Group, SectionCaption } from './rows';
import type { SettingsModel } from './useSettings';

export function StorageSection({
  m,
  defaultOpen = false,
}: {
  m: SettingsModel;
  defaultOpen?: boolean;
}) {
  const split = useSplitLayout();
  const maxGb = CACHE_SIZES_GB[m.values.max_cache_size] ?? CACHE_SIZES_GB[1];
  return (
    <View style={split ? styles.compact : styles.root}>
      <SectionCaption
        title={t('SETTINGS_TEMPORARY_FILES')}
        gap={split ? 17 : 18}
      />
      <Group gap={split ? 22 : 30} after={0}>
        <View style={{ marginBottom: split ? space.xs : space['3xs'] }}>
          <View style={styles.sizeRow}>
            <AppText variant="Input" style={styles.label}>
              {t('SETTINGS_CURRENT_CACHE_SIZE')}
            </AppText>
            <AppText variant="Input/Value">
              {formatCacheSize(m.cacheBytes)}
            </AppText>
          </View>
          <ProgressBar
            label={t('SETTINGS_CURRENT_CACHE_SIZE')}
            radius={3}
            height={20}
            value={cacheFraction(m.cacheBytes, maxGb)}
          />
        </View>
        <Dropdown
          label={t('SETTINGS_MAX_CACHE_SIZE')}
          helper={t('SETTINGS_SETS_HOW_MUCH_STORAGE_THE_APP')}
          value={String(m.values.max_cache_size)}
          options={CACHE_SIZES_GB.map((gb, i) => ({
            value: String(i),
            label: formatMaxCache(gb),
          }))}
          defaultOpen={defaultOpen}
          onChange={v => m.set('max_cache_size', Number(v))}
        />
        <View>
          <Button
            big={!split}
            tone="outline"
            label={t('SETTINGS_CLEAN_CACHE')}
            disabled={m.cacheBytes === 0}
            onPress={() => {
              m.clearCache();
            }}
          />
          <AppText
            variant={split ? 'Caption2' : 'B3'}
            style={[styles.helper, split && styles.center]}
          >
            {t('SETTINGS_CLEARS_DOWNLOADED_FILES_USED_TO_SPEED')}
          </AppText>
        </View>
      </Group>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { paddingTop: space['10'] },
  compact: { paddingTop: space['3xs'] },
  center: { textAlign: 'center' },
  sizeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: space.lg,
  },
  label: { flexShrink: 1, marginRight: space.md },
  helper: { marginTop: space.lg, color: colors.gray },
});
