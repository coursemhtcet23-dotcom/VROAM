import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { render, screen, userEvent } from '@testing-library/react-native';
import { Text } from 'react-native';

import {
  fakeRidesRepository,
  lobbyMember,
  meterDue,
  meterPerson,
  meterRide,
  rideDetail,
} from '../../../../jest/rideFixtures';
import {
  OnboardingContextProvider,
  type OnboardingContextValue,
} from '../../../features/onboarding/OnboardingProvider';
import type { MeterRideState } from '../../../features/rides/meter';
import type { RidesRepository } from '../../../features/rides/ridesRepository';
import { RidesRepositoryProvider } from '../../../features/rides/RidesProvider';
import type { RootStackParamList } from '../../../navigation/types';
import { MeterPayScreen } from '../MeterPayScreen';
import { MeterRideScreen } from '../MeterRideScreen';
import { MeterStopScreen } from '../MeterStopScreen';
import { PaymentQrScreen } from '../PaymentQrScreen';
import { RideDetailScreen } from '../RideDetailScreen';
import { RideLobbyScreen } from '../RideLobbyScreen';
import { StartRideScreen } from '../StartRideScreen';

jest.mock('../../../../modules/upi-apps', () => ({
  listUpiApps: jest.fn(() => []),
  openUpiAppHome: jest.fn(() => true),
}));

const Stack = createNativeStackNavigator<RootStackParamList>();
const onboarding: OnboardingContextValue = {
  state: { status: 'idle' },
  reload: jest.fn(),
  saveSetupDetails: jest.fn(),
  savePhone: jest.fn(),
  saveUpiId: jest.fn(),
  completeOnboarding: jest.fn(),
};
const EnterFareStub = () => <Text>Enter fare screen</Text>;

/** A repository whose ride is whatever `state` holds now, like the database. */
const fake = (initial: MeterRideState, overrides: Partial<jest.Mocked<RidesRepository>> = {}) => {
  const state = { current: initial };
  const rides = fakeRidesRepository({
    getMeterRide: jest.fn().mockImplementation(async () => ({ ok: true, data: state.current })),
    ...overrides,
  });
  return { rides, state };
};

async function open(
  rides: RidesRepository,
  initial: 'MeterRide' | 'RideLobby' | 'StartRide' | 'RideDetail' = 'MeterRide',
) {
  const user = userEvent.setup();
  await render(
    <OnboardingContextProvider value={onboarding}>
      <RidesRepositoryProvider repository={rides}>
        <NavigationContainer>
          <Stack.Navigator initialRouteName={initial} screenOptions={{ headerShown: false }}>
            <Stack.Screen
              name="MeterRide"
              component={MeterRideScreen}
              initialParams={{ rideId: 'ride-1' }}
            />
            <Stack.Screen
              name="RideLobby"
              component={RideLobbyScreen}
              initialParams={{ rideId: 'ride-1' }}
            />
            <Stack.Screen
              name="RideDetail"
              component={RideDetailScreen}
              initialParams={{ rideId: 'ride-1' }}
            />
            <Stack.Screen
              name="StartRide"
              component={StartRideScreen}
              initialParams={{ rideId: 'ride-1' }}
            />
            <Stack.Screen name="MeterStop" component={MeterStopScreen} />
            <Stack.Screen name="MeterPay" component={MeterPayScreen} />
            <Stack.Screen name="PaymentQr" component={PaymentQrScreen} />
            <Stack.Screen name="EnterFare" component={EnterFareStub} />
          </Stack.Navigator>
        </NavigationContainer>
      </RidesRepositoryProvider>
    </OnboardingContextProvider>,
  );
  return user;
}
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const owes = meterDue({ id: 'due-9', direction: 'you_owe', name: 'Chirag', upiAvailable: true });

describe('a rider', () => {
  it('gets off: enters the meter amount, then pays the person paying the driver', async () => {
    const { rides, state } = fake(meterRide('m-a'));
    rides.recordMeterStop.mockImplementation(async () => {
      state.current = meterRide('m-a', { started: true, lastPaise: 9000, dues: [owes] });
      return { ok: true, data: null };
    });
    const user = await open(rides);
    expect(await screen.findByText('Chirag is paying the driver')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'End of ride' })).toBeNull();
    await user.press(await button('I’m getting off'));
    await user.type(await screen.findByLabelText('Amount on the meter, in rupees'), '90');
    await user.press(screen.getByRole('button', { name: 'I’m getting off' }));

    expect(rides.recordMeterStop).toHaveBeenCalledWith(
      expect.objectContaining({
        rideId: 'ride-1',
        version: 4,
        amountPaise: 9000,
        offIds: ['m-a'],
        onIds: [],
        estimated: false,
      }),
    );
    expect(await screen.findByTestId('pay-amount')).toHaveTextContent('₹30');
    expect(screen.getByText('Your share, payable to Chirag')).toBeOnTheScreen();
    expect(screen.getByText(/Ask Chirag to open this ride in VROAM/)).toBeOnTheScreen();
    await user.press(await button('Report paid'));
    await user.press(await button('Yes, I’ve paid'));
    expect(rides.reportMeterDue).toHaveBeenCalledWith('due-9', 'upi');
    expect(await screen.findByTestId('meter-ride-screen')).toBeOnTheScreen();
  });

  it('can’t enter less than the last amount, and keeps what was typed when the ride changed', async () => {
    const { rides, state } = fake(meterRide('m-a', { started: true, lastPaise: 9000 }));
    rides.recordMeterStop.mockImplementation(async () => {
      state.current = meterRide('m-a', { started: true, version: 5, lastPaise: 9500 });
      return {
        ok: false,
        error: { kind: 'rideChanged', message: 'Someone just updated this ride.' },
      };
    });
    const user = await open(rides);
    await user.press(await button('I’m getting off'));
    const field = await screen.findByTestId('meter-amount-input');
    await user.type(field, '80');
    await user.press(screen.getByRole('button', { name: 'I’m getting off' }));
    expect(screen.getByText(/It can’t be less than ₹90/)).toBeOnTheScreen();
    expect(rides.recordMeterStop).not.toHaveBeenCalled();
    await user.clear(field);
    await user.type(field, '110');
    await user.press(screen.getByRole('button', { name: 'I’m getting off' }));
    expect(await screen.findByText('Someone just updated this ride.')).toBeOnTheScreen();
    expect(screen.getByTestId('meter-amount-input').props.value).toBe('110');
    expect(await screen.findByText(/The last amount was ₹95/)).toBeOnTheScreen();
  });

  it('accepts or declines paying the driver', async () => {
    const people = [
      meterPerson({ memberId: 'm-c', name: 'Chirag', isCollector: true }),
      meterPerson({ isProposed: true }),
    ];
    const { rides } = fake(meterRide('m-a', { people }));
    const user = await open(rides);
    expect(await screen.findByText('Chirag asks you to pay the driver')).toBeOnTheScreen();
    await user.press(await button('Yes, I’ll pay the driver'));
    expect(rides.respondToCollectorRole).toHaveBeenLastCalledWith('ride-1', true);
    await user.press(await button('No, ask someone else'));
    expect(rides.respondToCollectorRole).toHaveBeenLastCalledWith('ride-1', false);
  });

  it('can take back a report, and never confirm their own payment', async () => {
    const { rides } = fake(
      meterRide('m-a', { dues: [{ ...owes, status: 'payer_reported', method: 'cash' }] }),
    );
    const user = await open(rides);
    await user.press(await button('I haven’t paid yet'));
    expect(rides.withdrawMeterReport).toHaveBeenCalledWith('due-9');
    expect(screen.queryByRole('button', { name: 'Received' })).toBeNull();
  });
});

describe('the person paying the driver', () => {
  it('confirms money only after saying they received it', async () => {
    const { rides, state } = fake(meterRide('m-c', { dues: [meterDue()] }));
    rides.confirmMeterDue.mockImplementation(async () => {
      state.current = meterRide('m-c', { dues: [meterDue({ status: 'confirmed' })] });
      return { ok: true, data: 'confirmed' };
    });
    const user = await open(rides);
    expect(await screen.findByText('You’re paying the driver')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Not received' })).toBeNull();
    await user.press(await button('Received'));
    expect(await screen.findByText('Did you receive ₹30 from Asha Rao?')).toBeOnTheScreen();
    expect(rides.confirmMeterDue).not.toHaveBeenCalled();
    await user.press(await button('Yes, I received it'));
    expect(rides.confirmMeterDue).toHaveBeenCalledWith('due-1');
    expect(await screen.findByLabelText('Status: Received')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Received' })).toBeNull();
  });

  it('can say a reported payment didn’t arrive, and shows their own QR', async () => {
    const { rides } = fake(
      meterRide('m-c', {
        dues: [
          meterDue({ status: 'payer_reported', method: 'upi' }),
          meterDue({ id: 'due-2', name: 'Bina' }),
        ],
      }),
    );
    const user = await open(rides);
    await user.press(await button('Not received'));
    expect(await screen.findByText('₹30 from Asha Rao hasn’t arrived?')).toBeOnTheScreen();
    const choices = screen.getAllByRole('button', { name: 'Not received' });
    await user.press(choices[0]!);
    expect(rides.disputeMeterDue).toHaveBeenCalledWith('due-1');
    await user.press(await button('Show payment QR'));
    expect(await screen.findByTestId('payment-qr-code')).toBeOnTheScreen();
    expect(rides.getMeterQr).toHaveBeenCalledWith('ride-1');
    expect(rides.getPaymentQr).not.toHaveBeenCalled();
  });

  it('gets off and passes the role to someone who agreed', async () => {
    const { rides } = fake(
      meterRide('m-c', { dues: [meterDue({ status: 'payer_reported', method: 'upi' })] }),
    );
    const user = await open(rides);
    await user.press(await button('I’m getting off'));
    await user.type(await screen.findByTestId('meter-amount-input'), '150');
    expect(screen.getByTestId('meter-unanswered')).toHaveTextContent(/Asha Rao said they paid you/);
    expect(screen.getByRole('button', { name: 'I’m getting off' })).toBeDisabled();
    await user.press(screen.getByRole('radio', { name: 'Bina' }));
    await user.press(screen.getByRole('checkbox', { name: 'Bina agreed in person' }));
    await user.press(screen.getByRole('button', { name: 'I’m getting off' }));
    expect(rides.handOverCollector).toHaveBeenCalledWith(
      expect.objectContaining({
        amountPaise: 15000,
        alsoOffIds: [],
        nextMemberId: 'm-b',
        agreedInPerson: true,
      }),
    );
  });

  it('doesn’t need to choose when one person is left', async () => {
    const { rides } = fake(meterRide('m-c', { heldPaise: 3000 }));
    const user = await open(rides);
    await user.press(await button('I’m getting off'));
    await user.type(await screen.findByTestId('meter-amount-input'), '150');
    await user.press(screen.getByRole('checkbox', { name: 'Asha Rao' }));
    expect(
      screen.getByText(/Bina is the only one left.*and the ₹30 you received/),
    ).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'I’m getting off' }));
    expect(rides.handOverCollector).toHaveBeenCalledWith(
      expect.objectContaining({ alsoOffIds: ['m-a'], nextMemberId: 'm-b' }),
    );
  });

  it('records other people and who isn’t in yet', async () => {
    const { rides } = fake(meterRide('m-c'));
    const user = await open(rides);
    await user.press(await button('Bina isn’t in the auto yet'));
    expect(rides.setInAuto).toHaveBeenCalledWith('ride-1', 4, 'm-b', false);
    await user.press(await button('Someone is getting off or in'));
    await user.type(await screen.findByTestId('meter-amount-input'), '90');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.press(screen.getByRole('checkbox', { name: 'Asha Rao' }));
    await user.press(screen.getByRole('checkbox', { name: 'I’m not sure of the exact amount' }));
    await user.press(screen.getByRole('button', { name: 'Save' }));
    expect(rides.recordMeterStop).toHaveBeenCalledWith(
      expect.objectContaining({ offIds: ['m-a'], onIds: [], estimated: true }),
    );
  });

  it('asks someone to pay the driver instead', async () => {
    const { rides } = fake(meterRide('m-c'));
    const user = await open(rides);
    await user.press(await button('Ask someone else to pay the driver'));
    await user.press(await button('Ask Bina'));
    expect(rides.proposeCollector).toHaveBeenCalledWith('ride-1', 'm-b', false);
  });

  it('ends the ride only after reviewing the final amount', async () => {
    const { rides } = fake(meterRide('m-c', { started: true, lastPaise: 15000 }));
    const user = await open(rides);
    await user.press(await button('End of ride'));
    await user.type(await screen.findByTestId('meter-amount-input'), '200');
    await user.press(screen.getByRole('button', { name: 'Review final amount' }));
    expect(await screen.findByText('Final amount ₹200?')).toBeOnTheScreen();
    expect(screen.getByText(/Asha Rao and Bina will owe you their part/)).toBeOnTheScreen();
    expect(rides.finishMeterRide).not.toHaveBeenCalled();
    await user.press(await button('Yes, end the ride'));
    expect(rides.finishMeterRide).toHaveBeenCalledWith(
      expect.objectContaining({ amountPaise: 20000 }),
    );
  });

  it('undoes the last stop only after confirming', async () => {
    const { rides } = fake(
      meterRide('m-c', { started: true, lastPaise: 9000, canCorrect: true, canUndo: true }),
    );
    const user = await open(rides);
    await user.press(await button('Correct the last amount'));
    await user.press(await button('This didn’t happen, undo it'));
    expect(rides.correctMeterStop).not.toHaveBeenCalled();
    await user.press(await button('Undo it'));
    expect(rides.correctMeterStop).toHaveBeenCalledWith('ride-1', 4, null);
  });
});

describe('the whole ride', () => {
  it('shows the final fare and everyone’s part', async () => {
    const people = [
      meterPerson({
        memberId: 'm-c',
        name: 'Chirag',
        isCollector: true,
        state: 'off',
        sharePaise: 17000,
      }),
      meterPerson({ state: 'off', sharePaise: 3000 }),
    ];
    const { rides } = fake(meterRide('m-a', { rideStatus: 'completed', farePaise: 20000, people }));
    await open(rides);
    expect(await screen.findByText('Your part was ₹30')).toBeOnTheScreen();
    expect(screen.getByLabelText('Total: ₹200')).toBeOnTheScreen();
    expect(screen.getByLabelText('Chirag: ₹170')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'I’m getting off' })).toBeNull();
  });

  it('explains when it didn’t load, and loads again', async () => {
    const { rides } = fake(meterRide('m-a'));
    rides.getMeterRide.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'offline', message: 'You seem to be offline.' },
    });
    const user = await open(rides);
    expect(await screen.findByText('You seem to be offline.')).toBeOnTheScreen();
    await user.press(await button('Try again'));
    expect(await screen.findByText('Chirag is paying the driver')).toBeOnTheScreen();
  });

  it('lets the creator enter one total instead, until someone gets off', async () => {
    const { rides } = fake(meterRide('m-c', { canSwitch: true }));
    const user = await open(rides);
    await user.press(await button('Fixed fare? Enter the total'));
    expect(rides.setFareFlow).toHaveBeenCalledWith('ride-1', 'total');
    expect(await screen.findByText('Enter fare screen')).toBeOnTheScreen();
  });

  const creatorRide = (status: 'locked' | 'in_progress') => ({
    getRide: jest.fn().mockResolvedValue({
      ok: true,
      data: rideDetail({
        status,
        availability: status,
        viewerRole: 'creator',
        isCreator: true,
        joinable: false,
      }),
    }),
    listRideMembers: jest.fn().mockResolvedValue({ ok: true, data: [lobbyMember()] }),
  });

  it('starting an auto ride opens its screen straight away', async () => {
    const { rides } = fake(meterRide('m-c'), creatorRide('locked'));
    const user = await open(rides, 'StartRide');
    await user.press(await button('Yes, Start Ride'));
    expect(await screen.findByTestId('meter-ride-screen')).toBeOnTheScreen();
    expect(rides.startRide).toHaveBeenCalledTimes(1);
  });

  it('the lobby leads to the auto ride, or to one total fare after opening Uber', async () => {
    const auto = fake(meterRide('m-c'), creatorRide('in_progress'));
    const user = await open(auto.rides, 'RideLobby');
    expect(await button('Ride in progress')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Enter actual fare' })).toBeNull();
    await screen.unmount();

    const cab = fake(
      { flow: 'total', rideStatus: 'in_progress', canSwitch: true },
      creatorRide('in_progress'),
    );
    await open(cab.rides, 'RideLobby');
    expect(await button('Enter actual fare')).toBeOnTheScreen();
    cab.state.current = meterRide('m-c');
    await user.press(await button('Took an auto instead?'));
    expect(cab.rides.setFareFlow).toHaveBeenCalledWith('ride-1', 'meter');
    expect(await screen.findByTestId('meter-ride-screen')).toBeOnTheScreen();
  });

  it('ride details lead a rider to the auto ride, and load again if that failed', async () => {
    const detail = (status: 'in_progress' | 'awaiting_settlement') => ({
      getRide: jest.fn().mockResolvedValue({
        ok: true,
        data: rideDetail({ status, availability: status, viewerRole: 'rider', joinable: false }),
      }),
    });
    const auto = fake(meterRide('m-a'), detail('in_progress'));
    const user = await open(auto.rides, 'RideDetail');
    await user.press(await button('Ride in progress'));
    expect(await screen.findByText('Chirag is paying the driver')).toBeOnTheScreen();
    await screen.unmount();

    const settling = fake(
      meterRide('m-a', { rideStatus: 'awaiting_settlement' }),
      detail('awaiting_settlement'),
    );
    settling.rides.getMeterRide.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'offline', message: 'You seem to be offline.' },
    });
    await open(settling.rides, 'RideDetail');
    await user.press(await button('Load payment details again'));
    expect(await button('Fare and payments')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Your payment' })).toBeNull();
  });
});
