import { PixelRatio } from 'react-native';
import { u } from '@dcl/ui-native';

// Cloudflare Worker (dcl-regenesislabs/thumbs): a WebP of the picture at the asked width, or a
// redirect to the original when it can't resize it.
const SERVICE = 'https://thumbs.dclregenesislabs.xyz/';
// The only sources the service accepts.
const RESIZABLE = /^https:\/\/[^/?#]+\.decentraland\.(org|zone)\//;

/** `url` resized to cover a `width`×`height` box (design units); other URLs come back as they are. */
export function thumbnail(url: string, width: number, height: number): string {
  if (!RESIZABLE.test(url)) {
    return url;
  }
  // Scene and event pictures are 16:9: covering a taller box needs a wider picture.
  const pixels = PixelRatio.getPixelSizeForLayoutSize(
    u(Math.max(width, (height * 16) / 9)),
  );
  return `${SERVICE}?url=${encodeURIComponent(url)}&w=${pixels}`;
}
