import { StyleSheet, View } from 'react-native';
import { colors, ProfilePicture, u } from '@dcl/ui-native';

const AVATAR = 30;

/** Figma `List/Friend` ProfilePic, in its 60 px box: the avatar colour, a 2.143 px ring in White 50 %
 * (a lighter tone of the colour) and a 54 px picture inside. */
const RING = 2.143 / 60;
const PICTURE = 54 / 60;

export function Avatar({
  uri,
  size = AVATAR,
  backdrop = '#D4E85A',
}: {
  uri: string;
  /** Design units. */
  size?: number;
  backdrop?: string;
}) {
  const picture = size * PICTURE;
  return (
    <View
      style={[
        styles.ring,
        {
          width: u(size),
          height: u(size),
          borderRadius: u(size / 2),
          borderWidth: u(size * RING),
          backgroundColor: backdrop,
        },
      ]}
    >
      <ProfilePicture
        uri={uri}
        size={picture}
        fallback={
          <>
            <View
              style={[
                styles.head,
                {
                  width: u(picture * 0.42),
                  top: u(picture * 0.16),
                  left: u(picture * 0.29),
                },
              ]}
            />
            <View
              style={[
                styles.body,
                {
                  width: u(picture * 0.8),
                  top: u(picture * 0.6),
                  left: u(picture * 0.1),
                },
              ]}
            />
          </>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  ring: {
    borderColor: colors.white50,
    alignItems: 'center',
    justifyContent: 'center',
  },
  head: {
    position: 'absolute',
    aspectRatio: 1,
    borderRadius: 999,
    backgroundColor: '#E9B596',
  },
  body: {
    position: 'absolute',
    height: '60%',
    borderRadius: 999,
    backgroundColor: '#3C2A5A',
  },
});
