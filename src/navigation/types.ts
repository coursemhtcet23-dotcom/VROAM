import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { CompositeScreenProps, NavigatorScreenParams } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import type { AdminCommunity } from '../features/admin/admin';
import type { SignInFailureReason } from '../features/auth/googleSignIn';
import type { GeoPoint, PickedLocation } from '../features/location/places';
import type { MeterAction } from '../features/rides/meter';

/** Features reachable from the shell that later tasks will implement. */
export type ComingSoonFeature = 'savedPlaces' | 'settings';

/** Signed-out screens. */
export type OnboardingStackParamList = {
  SignIn: undefined;
  SignInFailed: { reason: SignInFailureReason };
};

/** Signed-in onboarding steps (Figma 2:10 → 2:14 → 2:18 → 2:22). */
export type SetupStackParamList = {
  ProfileSetup: undefined;
  CommunitySelection: undefined;
  SetupComplete: undefined;
};

/** Create ride steps (Figma 2:34 → 2:38 → 14:21). */
export type CreateRideStackParamList = {
  Audience: undefined;
  Details: undefined;
  Review: undefined;
};

/** Bottom tabs from the Figma Home/Profile frames: Home, Rides, Profile (no Chats tab). */
export type MainTabParamList = {
  Home: undefined;
  Rides: undefined;
  Profile: undefined;
};

/** Query parameters Supabase appends to the OAuth redirect (`vroam://auth/callback?…`). */
export type AuthCallbackRouteParams = {
  code?: string;
  error?: string;
  error_description?: string;
};

export type RootStackParamList = {
  Loading: undefined;
  ConfigError: undefined;
  AccountError: undefined;
  Onboarding: NavigatorScreenParams<OnboardingStackParamList> | undefined;
  AuthCallback: AuthCallbackRouteParams | undefined;
  Setup: NavigatorScreenParams<SetupStackParamList> | undefined;
  Main: NavigatorScreenParams<MainTabParamList> | undefined;
  /** Join/leave communities after onboarding (Home "See All", Profile "My Communities"). */
  Communities: undefined;
  CreateRide: NavigatorScreenParams<CreateRideStackParamList> | undefined;
  /** Posted confirmation (14:25); replaces the create flow so back can’t re-open review. */
  RidePosted: { rideId: string };
  /** One community's ride feed (2:30, no results 14:17), opened from Home. */
  CommunityRides: {
    communityId: string;
    name: string;
    logoUrl: string | null;
    memberCount: number;
  };
  /** A single ride from the feed, history or a deep link (`vroam://ride/<id>`). */
  RideDetail: { rideId: string };
  /**
   * The signed-in user's request or seat on a ride (14:33 pending, 14:41 accepted, 14:45
   * declined, 14:73 withdrawn, 14:61 removed, 14:69 ride cancelled). `outcome: 'full'` shows
   * 14:49 after a request was refused for capacity.
   */
  JoinRequest: { rideId: string; outcome?: 'full' };
  /** Withdraw confirmation (14:37). */
  WithdrawRequest: { rideId: string; requestId: string };
  /** The creator's request inbox: accept or decline. */
  RideRequests: { rideId: string };
  /** The creator's lobby (2:46): members, capacity, start and cancel. */
  RideLobby: { rideId: string };
  /** The ride's group chat (VROAM-21); `route` is the ride's "From → To" line, when known. */
  RideChat: { rideId: string; route?: string };
  /** Early-start confirmation (2:50). */
  StartRide: { rideId: string };
  /** Rider's leave confirmation (14:53). */
  LeaveRide: { rideId: string };
  /** Creator's remove-rider confirmation (14:57). */
  RemoveRider: { rideId: string; memberId: string };
  /** Creator's cancel confirmation (14:65). */
  CancelRide: { rideId: string };
  /** Creator enters the actual fare paid, step 1 of 2 (2:54). */
  EnterFare: { rideId: string };
  /**
   * Fare split (2:58). With farePaise (whole paise) it is the creator's review of that fare,
   * step 2 of 2; without it, the committed split.
   */
  FareSplit: { rideId: string; farePaise?: number };
  /** A rider's own payment status (layout from 14:77). */
  RidePayment: { rideId: string };
  /** Pay the creator by UPI (scan their QR, or copy and pay) or cash (2:66), then report it. */
  PayShare: { rideId: string };
  /** The creator's settlement dashboard (2:70; all confirmed 2:74). */
  Settlement: { rideId: string };
  /**
   * The payment QR of the person owed, one per person who still has to pay (VROAM-20). `meter`
   * is set on an auto paid for as people get off, where that is whoever pays the driver.
   */
  PaymentQr: { rideId: string; meter?: true };
  /** An auto paid for as people get off (docs/METER_SPLIT_SPEC.md): people, amounts, payments. */
  MeterRide: { rideId: string };
  /** Enter the amount on the meter for one of the things that can happen on that ride. */
  MeterStop: { rideId: string; action: MeterAction };
  /** Pay one amount on that ride to the person paying the driver, then report it. */
  MeterPay: { rideId: string; dueId: string };
  /** The creator reviews one rider's payment: confirm or mark not received (layout 14:81). */
  PaymentReview: { rideId: string; fareShareId: string };
  /** The signed-in user's notification inbox, from the Home bell (2:26). */
  Notifications: undefined;
  /** Shares the user owes or is owed, from Profile → Payment History (2:82). */
  PaymentHistory: undefined;
  /** Profile → UPI ID (VROAM-15): add a UPI ID, or view and change the saved one. */
  UpiId: undefined;
  /** Profile → Phone number (VROAM-25): view and change the saved number; it can't be removed. */
  PhoneNumber: undefined;
  /**
   * Asks an account set up before VROAM-25 for its missing phone number and UPI ID, before it
   * posts a ride or requests a seat.
   */
  ContactDetails: { reason?: 'ride' | 'request' } | undefined;
  /** Profile → Push notifications (VROAM-16): turn push on or off for this phone. */
  PushNotifications: undefined;
  /** Profile → Delete account (VROAM-14): delete your own account once nothing blocks it. */
  DeleteAccount: undefined;
  /**
   * Full-screen map picker (VROAM-17) for ride From/To and seat pickup/drop-off. The result
   * goes back through features/location/pickLocation.ts under requestId.
   */
  LocationPicker: {
    requestId: string;
    title: string;
    initial: PickedLocation | null;
    near: GeoPoint | null;
    /** Who will see this pin (VROAM-18); seat requests only, never a ride's From/To. */
    sharingNotice?: string;
    /**
     * The other place of the pair (VROAM-23), e.g. the pickup while choosing the drop-off, so
     * the picker can warn when both pins are on almost the same spot. Never someone else's pin.
     */
    other?: { label: string; point: GeoPoint };
  };
  ComingSoon: { feature: ComingSoonFeature };
  /**
   * Admin tools (Task 11; no Figma frames), from Profile → Admin tools. Shown only to staff,
   * but every admin function checks the caller's role itself.
   */
  Admin: undefined;
  AdminMembershipRequests: undefined;
  AdminReports: undefined;
  /** A ride chat report's messages (VROAM-21); each opening is audited. */
  AdminReportChat: { reportId: string; reportedUserName: string };
  /** Admins only. */
  AdminCommunities: undefined;
  /** Create (no community) or edit/archive the given community. Admins only. */
  AdminCommunityForm: { community?: AdminCommunity } | undefined;
  /** Admins only. */
  AdminUsers: undefined;
  AdminAuditLog: undefined;
};

export type RootStackScreenProps<T extends keyof RootStackParamList> = NativeStackScreenProps<
  RootStackParamList,
  T
>;

export type OnboardingScreenProps<T extends keyof OnboardingStackParamList> = CompositeScreenProps<
  NativeStackScreenProps<OnboardingStackParamList, T>,
  RootStackScreenProps<keyof RootStackParamList>
>;

export type SetupScreenProps<T extends keyof SetupStackParamList> = CompositeScreenProps<
  NativeStackScreenProps<SetupStackParamList, T>,
  RootStackScreenProps<keyof RootStackParamList>
>;

export type CreateRideScreenProps<T extends keyof CreateRideStackParamList> = CompositeScreenProps<
  NativeStackScreenProps<CreateRideStackParamList, T>,
  RootStackScreenProps<keyof RootStackParamList>
>;

export type MainTabScreenProps<T extends keyof MainTabParamList> = CompositeScreenProps<
  BottomTabScreenProps<MainTabParamList, T>,
  RootStackScreenProps<keyof RootStackParamList>
>;

declare global {
  namespace ReactNavigation {
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    interface RootParamList extends RootStackParamList {}
  }
}
