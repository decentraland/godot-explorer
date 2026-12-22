import { Linking, StyleSheet, Text, View } from 'react-native';
import { AppText } from './AppText';
import { colors, space } from './tokens';

const URL_PATTERN = /(https?:\/\/[^\s]+)/g;

/** Splits text so every http(s) URL is its own tappable part. */
function splitLinks(text: string): { text: string; url?: string }[] {
  return text
    .split(URL_PATTERN)
    .filter(part => part !== '')
    .map(part =>
      /^https?:\/\//.test(part) ? { text: part, url: part } : { text: part },
    );
}

/** A sheet's description: an `H6` uppercase label in Lavender 50 over `B1` Pearl text, where every
 * http(s) URL is a periwinkle link that opens in the browser. Figma draws it in the Discover sheets
 * ("Text": Title + Description), not as a component.
 */
export function Description({ label, text }: { label: string; text: string }) {
  return (
    <View>
      <AppText variant="H6" style={styles.label}>
        {label}
      </AppText>
      <AppText variant="B1" style={styles.text}>
        {splitLinks(text).map((part, i) =>
          part.url ? (
            <Text
              key={i}
              style={styles.link}
              onPress={() => Linking.openURL(part.url!).catch(() => undefined)}
            >
              {part.text}
            </Text>
          ) : (
            part.text
          ),
        )}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  label: { color: colors.lavender50, textTransform: 'uppercase' },
  text: { marginTop: space['14'], color: colors.pearl },
  link: { color: colors.periwinkle },
});
