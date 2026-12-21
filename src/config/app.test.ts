import { CURRENCY, MAX_RIDE_GROUP_SIZE } from './app';

describe('product baselines', () => {
  it('uses INR and a four-person cap including the creator', () => {
    expect(CURRENCY).toBe('INR');
    expect(MAX_RIDE_GROUP_SIZE).toBe(4);
  });
});
