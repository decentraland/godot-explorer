import { StyleSheet, View } from 'react-native';
import { LinearFill } from './Gradient';
import { ProfilePicture } from './ProfilePicture';
import { colors } from './tokens';
import { u } from './scale';

/** `Icon/NavBar` Profile, in 82 px box units: the disc is 72, the ring 1 (4 selected). */
const DISC = 72 / 82;
const RING = { idle: 1 / 82, active: 4 / 82 };

/** Figma `NavBar/Item` Profile: the user's picture in a ringed disc. The ring and the disc are this
 * button's own (idle: Snow ring on a white to Lavender Light disc; selected: a thicker Orchid ring on
 * a Lavender Light disc); the picture is the shared `ProfilePicture` on a transparent backdrop, so
 * the three stay concentric. `size` is the item box in design units.
 * Figma NavBar/Item: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=635-107
 */
export function NavProfile({
  size,
  selected = false,
  picture,
}: {
  size: number;
  selected?: boolean;
  picture?: string;
}) {
  const disc = size * DISC;
  const ring = size * RING[selected ? 'active' : 'idle'];
  return (
    <View style={[styles.box, { width: u(size), height: u(size) }]}>
      <View
        style={[
          styles.disc,
          {
            width: u(disc),
            height: u(disc),
            borderRadius: u(disc / 2),
            borderWidth: u(ring),
            borderColor: selected ? colors.orchid : colors.snow,
            backgroundColor: selected ? colors.lavenderLight : undefined,
          },
        ]}
      >
        {!selected && (
          <LinearFill
            angle={135}
            stops={[
              { offset: 0, color: colors.white },
              { offset: 1, color: colors.lavenderLight },
            ]}
          />
        )}
        {!!picture && (
          <ProfilePicture
            uri={picture}
            size={disc - 2 * ring}
            skeletonTheme="light"
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', justifyContent: 'center' },
  disc: { overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
});
