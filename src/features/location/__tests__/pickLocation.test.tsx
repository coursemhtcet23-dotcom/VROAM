import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { LocationPinRow } from '../../../components';
import { viewFor } from '../../../components/LocationsMap';
import { registerPicker, resolvePicker, usePickLocation } from '../pickLocation';
import type { PickedLocation } from '../places';

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => ({ navigate: mockNavigate }),
}));

const VJTI: PickedLocation = { name: 'VJTI Campus', point: { lat: 19.022978, lng: 72.856978 } };

function Harness({ onPicked }: { onPicked: (p: PickedLocation) => void }) {
  const pick = usePickLocation(onPicked);
  return (
    <LocationPinRow
      testID="pin"
      label="From"
      pinned={false}
      onPick={() => pick({ title: 'From', near: VJTI.point })}
      onRemove={jest.fn()}
    />
  );
}

describe('pickLocation', () => {
  beforeEach(() => mockNavigate.mockClear());

  it('delivers a result once, and ignores later results for the same request', () => {
    const resolve = jest.fn();
    const id = registerPicker(resolve);
    resolvePicker(id, VJTI);
    resolvePicker(id, null);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(resolve).toHaveBeenCalledWith(VJTI);
  });

  it('opens the picker and passes back only a confirmed place', async () => {
    const onPicked = jest.fn();
    await render(<Harness onPicked={onPicked} />);
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Choose From on the map'));
    });
    expect(mockNavigate).toHaveBeenCalledWith('LocationPicker', {
      requestId: expect.any(String),
      title: 'From',
      initial: null,
      near: VJTI.point,
    });
    const first = (mockNavigate.mock.calls[0]?.[1] as { requestId: string }).requestId;
    resolvePicker(first, null);
    expect(onPicked).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Choose From on the map'));
    });
    const second = (mockNavigate.mock.calls[1]?.[1] as { requestId: string }).requestId;
    expect(second).not.toBe(first);
    resolvePicker(second, VJTI);
    expect(onPicked).toHaveBeenCalledWith(VJTI);
  });

  it('shows a pinned place with Change and Remove', async () => {
    const onPick = jest.fn();
    const onRemove = jest.fn();
    await render(<LocationPinRow label="To" pinned onPick={onPick} onRemove={onRemove} />);
    expect(screen.getByText('Pinned on map')).toBeOnTheScreen();
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Change the To pin'));
      fireEvent.press(screen.getByLabelText('Remove the To pin'));
    });
    expect(onPick).toHaveBeenCalled();
    expect(onRemove).toHaveBeenCalled();
  });
});

describe('LocationsMap viewFor', () => {
  it('fits several pins and centres a single one', () => {
    expect(
      viewFor([
        { lat: 19.2289, lng: 72.857208 },
        { lat: 19.022978, lng: 72.856978 },
      ]),
    ).toEqual({
      bounds: [72.856978, 19.022978, 72.857208, 19.2289],
      padding: { top: 40, right: 40, bottom: 40, left: 40 },
    });
    expect(viewFor([{ lat: 19.02, lng: 72.85 }])).toEqual({ center: [72.85, 19.02], zoom: 15 });
  });
});
