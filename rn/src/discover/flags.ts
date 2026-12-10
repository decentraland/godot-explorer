export type DiscoverFlag = 'storyViewer';

// Remote-config values land here; the feature ships dark.
let flags: Record<DiscoverFlag, boolean> = {
  storyViewer: false,
};

export const getFlag = (name: DiscoverFlag): boolean => flags[name];

export const setFlags = (next: Partial<Record<DiscoverFlag, boolean>>) => {
  flags = { ...flags, ...next };
};
