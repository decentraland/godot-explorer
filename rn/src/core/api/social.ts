import type * as Native from '../native';

/** What the friends client in `src/social` needs from the core. */
export type SocialApi = Pick<
  typeof Native,
  'socialSignedHeaders' | 'setBlockedUsers' | 'setChatMutes' | 'nearbyPlayers'
>;
