import { Pressable, StyleSheet, View } from 'react-native';
import {
  AppText,
  colors,
  fonts,
  Icon,
  minTouchTarget,
  u,
} from '@dcl/ui-native';
import { t } from '../i18n';
import { shortAddress } from './logic';
import type { Profile } from './types';

const SIZES = {
  portrait: { name: 21, tag: 16, address: 15 },
  landscape: { name: 18, tag: 14, address: 13 },
} as const;

/** Name + tag and the short address, each with a copy icon (the name's sits at the far right in portrait). */
export function ProfileHeader({
  profile,
  size,
  onCopyName,
  onCopyAddress,
  showAddress = true,
}: {
  profile: Profile;
  size: keyof typeof SIZES;
  onCopyName: () => void;
  onCopyAddress: () => void;
  showAddress?: boolean;
}) {
  const font = SIZES[size];
  const portrait = size === 'portrait';
  const copyName = (
    <CopyButton
      label={t('PROFILE_COPY_NAME')}
      onPress={onCopyName}
      size={portrait ? 32 : 26}
    />
  );
  return (
    <View>
      <View style={[styles.nameRow, portrait && styles.portraitRow]}>
        <AppText
          variant="H2"
          numberOfLines={1}
          style={[
            styles.name,
            { fontSize: u(font.name) },
            !portrait && styles.landscapeName,
          ]}
        >
          {profile.name}
        </AppText>
        {profile.hasClaimedName ? (
          <View style={styles.seal}>
            <Icon name="nameVerified" size={font.tag + 2} />
          </View>
        ) : (
          <AppText
            variant="body"
            style={[
              styles.tag,
              { fontSize: u(font.tag) },
              portrait ? styles.portraitTag : styles.landscapeTag,
            ]}
          >{`#${profile.tag}`}</AppText>
        )}
        {portrait && <View style={styles.push} />}
        {portrait && copyName}
      </View>
      {showAddress && (
        <View
          style={[
            styles.addressRow,
            portrait ? styles.portraitGap : styles.landscapeGap,
          ]}
        >
          <AppText
            variant={portrait ? 'H5' : 'body'}
            style={[styles.address, { fontSize: u(font.address) }]}
          >
            {shortAddress(profile.address)}
          </AppText>
          <CopyButton
            label={t('PROFILE_COPY_ADDRESS')}
            onPress={onCopyAddress}
            size={portrait ? 25 : 20}
          />
        </View>
      )}
    </View>
  );
}

function CopyButton({
  label,
  onPress,
  size,
}: {
  label: string;
  onPress: () => void;
  size: number;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={Math.max(0, (minTouchTarget - size) / 2)}
      onPress={onPress}
      style={styles.copy}
    >
      <Icon name="copy" size={size} color={colors.snow} strokeWidth={2} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  nameRow: { flexDirection: 'row', alignItems: 'baseline' },
  portraitRow: { alignItems: 'center' },
  portraitTag: { lineHeight: u(20), color: colors.white70, marginTop: u(4) },
  name: { flexShrink: 1 },
  landscapeName: { lineHeight: u(22) },
  landscapeTag: { marginLeft: u(15), color: colors.white70, lineHeight: u(17) },
  tag: { marginLeft: u(8), color: colors.silver, fontFamily: fonts.regular },
  seal: { marginLeft: u(6), alignSelf: 'center' },
  push: { flex: 1 },
  addressRow: { flexDirection: 'row', alignItems: 'center' },
  portraitGap: { marginTop: u(6) },
  landscapeGap: { marginTop: u(4) },
  address: { color: colors.lavenderLight, fontFamily: fonts.medium },
  copy: { marginLeft: u(10), alignSelf: 'center' },
});
