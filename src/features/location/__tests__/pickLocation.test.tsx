import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { PlaceField } from '../../../components';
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
    <PlaceField
      testID="pin"
      label="From"
      name={null}
      placeholder="Choose where the ride starts"
      onPress={() => pick({ title: 'From', near: VJTI.point })}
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
      fireEvent.press(screen.getByLabelText('From: not chosen'));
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
      fireEvent.press(screen.getByLabelText('From: not chosen'));
    });
    const second = (mockNavigate.mock.calls[1]?.[1] as { requestId: string }).requestId;
    expect(second).not.toBe(first);
    resolvePicker(second, VJTI);
    expect(onPicked).toHaveBeenCalledWith(VJTI);
  });

  it('shows an empty place as not chosen, with no way to type a name', async () => {
    await render(
      <PlaceField
        label="To"
        name={null}
        placeholder="Choose where the ride ends"
        onPress={jest.fn()}
      />,
    );
    expect(screen.getByText('Choose where the ride ends')).toBeOnTheScreen();
    expect(screen.getByText('Choose on map')).toBeOnTheScreen();
    expect(screen.queryByText('Exact location set')).toBeNull();
    // The placeholder is plain text, not a text input: the name comes only from the picker.
    expect(screen.queryByPlaceholderText('Choose where the ride ends')).toBeNull();
  });

  it('shows a confirmed place with its name, Exact location set and Change', async () => {
    const onPress = jest.fn();
    await render(
      <PlaceField
        label="To"
        name="VJTI Campus"
        placeholder="Choose where the ride ends"
        onPress={onPress}
        error={undefined}
      />,
    );
    expect(screen.getByText('VJTI Campus')).toBeOnTheScreen();
    expect(screen.getByText('Exact location set')).toBeOnTheScreen();
    expect(screen.getByText('Change')).toBeOnTheScreen();
    await act(async () => {
      fireEvent.press(screen.getByLabelText('To: VJTI Campus, exact location set'));
    });
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('passes the other place of the pair to the picker for the same-spot warning', async () => {
    function Pair() {
      const pick = usePickLocation(jest.fn());
      return (
        <PlaceField
          label="To"
          name={null}
          placeholder="Choose where the ride ends"
          onPress={() => pick({ title: 'To', other: { label: 'From', point: VJTI.point } })}
        />
      );
    }
    await render(<Pair />);
    await act(async () => {
      fireEvent.press(screen.getByLabelText('To: not chosen'));
    });
    expect(mockNavigate).toHaveBeenCalledWith(
      'LocationPicker',
      expect.objectContaining({ other: { label: 'From', point: VJTI.point } }),
    );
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
