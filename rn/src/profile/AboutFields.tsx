import { StyleSheet, View } from 'react-native';
import {
  AppText,
  colors,
  IconProfile,
  ProfileIconType,
  u,
} from '@dcl/ui-native';
import type { I18nKey } from '../i18n';
import { t } from '../i18n';
import {
  GENDERS,
  optionLabel,
  ORIENTATIONS,
  PRONOUNS,
  RELATIONSHIPS,
} from './options';
import type { AboutKey } from './logic';
import type { Profile } from './types';

const META: Record<AboutKey, { label: I18nKey; icon: ProfileIconType }> = {
  country: { label: 'PROFILE_COUNTRY', icon: 'Country' },
  language: { label: 'PROFILE_LANGUAGE', icon: 'Language' },
  pronouns: { label: 'PROFILE_PRONOUNS', icon: 'Pronouns' },
  gender: { label: 'PROFILE_GENDER', icon: 'Gender' },
  relationshipStatus: {
    label: 'PROFILE_RELATIONSHIP_STATUS',
    icon: 'Relationship',
  },
  sexualOrientation: {
    label: 'PROFILE_SEXUAL_ORIENTATION',
    icon: 'SexOrientation',
  },
  employmentStatus: {
    label: 'PROFILE_EMPLOYMENT_STATUS',
    icon: 'EmploymentStatus',
  },
  profession: { label: 'PROFILE_PROFESSION', icon: 'Profession' },
  realName: { label: 'PROFILE_REAL_NAME', icon: 'RealName' },
  hobbies: { label: 'PROFILE_HOBBY', icon: 'Hobbies' },
};

const display = (profile: Profile, key: AboutKey): string => {
  switch (key) {
    case 'pronouns':
      return optionLabel(PRONOUNS, profile.pronouns, t);
    case 'gender':
      return optionLabel(GENDERS, profile.gender, t);
    case 'sexualOrientation':
      return optionLabel(ORIENTATIONS, profile.sexualOrientation, t);
    case 'relationshipStatus':
      return optionLabel(RELATIONSHIPS, profile.relationshipStatus, t);
    default:
      return profile[key];
  }
};

/** Icon + caps label over the value, laid out in `columns` equal columns. */
export function AboutFields({
  profile,
  keys,
  columns,
}: {
  profile: Profile;
  keys: AboutKey[];
  columns: 2 | 3;
}) {
  const rows: AboutKey[][] = [];
  for (let i = 0; i < keys.length; i += columns) {
    rows.push(keys.slice(i, i + columns));
  }
  return (
    <View>
      {rows.map((row, index) => (
        <View
          key={row[0]}
          style={[
            styles.row,
            columns === 2 && styles.portrait,
            index > 0 && styles.nextRow,
          ]}
        >
          {Array.from({ length: columns }, (_, i) => {
            const key = row[i];
            return (
              <View key={key ?? `empty${i}`} style={styles.cell}>
                {key && (
                  <>
                    <View style={styles.label}>
                      <IconProfile
                        type={META[key].icon}
                        size={12}
                        color={colors.lavenderLight}
                      />
                      <AppText variant="Tags" style={styles.labelText}>
                        {t(META[key].label)}
                      </AppText>
                    </View>
                    <AppText variant="Modal/Body" style={styles.value}>
                      {display(profile, key)}
                    </AppText>
                  </>
                )}
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row' },
  nextRow: { marginTop: u(10) },
  portrait: { gap: u(12) },
  cell: { flex: 1 },
  label: { flexDirection: 'row', alignItems: 'center' },
  labelText: { flexShrink: 1, color: colors.lavenderLight },
  value: { color: colors.snow, marginTop: u(2) },
});
