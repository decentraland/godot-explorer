// The core keeps `InWorld` while the preview is an overlay over a running world, so the mock has to
// do the same: while it threw on `showAvatarPreview` in `InWorld`, screens that preview the avatar
// over a world worked on the device and failed (or silently skipped the close) in tests.
import { createMockBus } from '../src/core/mock/emitter';
import { createMockControl } from '../src/core/mock/control';
import { State } from '../src/core/native';

const rect = { x: 0, y: 0, width: 100, height: 100 };
const inWorld = () =>
  createMockBus(new State.InWorld({ realm: 'mock', parcel: { x: 0, y: 0 } }));

describe('preview overlay', () => {
  it('shows over a world without leaving InWorld', () => {
    const bus = inWorld();
    createMockControl(bus).showAvatarPreview(rect, false);
    expect(bus.state().tag).toBe('InWorld');
  });

  it('stays InWorld once the overlay is closed', () => {
    const bus = inWorld();
    const control = createMockControl(bus);
    control.showAvatarPreview(rect, false);
    control.hideAvatarPreview();
    expect(bus.state().tag).toBe('InWorld');
  });

  it('hides a standalone preview back to SignedIn', () => {
    const bus = createMockBus(new State.SignedIn());
    const control = createMockControl(bus);
    control.showAvatarPreview(rect, false);
    expect(bus.state().tag).toBe('AvatarPreview');
    control.hideAvatarPreview();
    expect(bus.state().tag).toBe('SignedIn');
  });

  it('rejects a close with nothing to close', () => {
    const bus = createMockBus(new State.SignedIn());
    expect(() => createMockControl(bus).hideAvatarPreview()).toThrow();
  });
});
