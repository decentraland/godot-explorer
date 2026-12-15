import { create } from 'react-test-renderer';
import { ArtFill } from '../src/menu/ArtFill';

describe('ArtFill', () => {
  it('renders for any seed', () => {
    expect(() => create(<ArtFill seed="Genesis Plaza" />)).not.toThrow();
    expect(() => create(<ArtFill />)).not.toThrow();
  });
});
