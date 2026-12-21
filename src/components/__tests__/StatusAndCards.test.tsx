import { render, screen } from '@testing-library/react-native';

import { CommunityRow } from '../CommunityRow';
import { RideCard } from '../RideCard';
import { StatusPill } from '../StatusPill';

describe('presentational components', () => {
  it('labels a status pill for screen readers', async () => {
    await render(<StatusPill label="Request pending" />);
    expect(screen.getByLabelText('Status: Request pending')).toBeOnTheScreen();
  });

  it('summarises a ride card in one accessible label', async () => {
    await render(
      <RideCard
        origin="Origin A"
        destination="Destination B"
        departureLabel="Departure label"
        capacityLabel="Capacity label"
        hostName="Host Name"
      />,
    );
    expect(
      screen.getByLabelText(
        'Ride from Origin A to Destination B, Departure label, Capacity label, hosted by Host Name',
      ),
    ).toBeOnTheScreen();
  });

  it('makes a community row a button only when it is pressable', async () => {
    await render(<CommunityRow name="Community" subtitle="Subtitle" onPress={jest.fn()} />);
    expect(screen.getByRole('button', { name: 'Community, Subtitle' })).toBeOnTheScreen();
  });
});
