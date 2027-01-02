import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { useAuth } from '../features/auth/AuthProvider';
import { LiveBannerHost } from '../features/live/LiveBannerHost';
import { useOnboarding } from '../features/onboarding/OnboardingProvider';
import { AdminCommunitiesScreen } from '../screens/admin/AdminCommunitiesScreen';
import { AdminCommunityFormScreen } from '../screens/admin/AdminCommunityFormScreen';
import { AdminHomeScreen } from '../screens/admin/AdminHomeScreen';
import { AdminUsersScreen } from '../screens/admin/AdminUsersScreen';
import { AuditLogScreen } from '../screens/admin/AuditLogScreen';
import { MembershipRequestsScreen } from '../screens/admin/MembershipRequestsScreen';
import { ReportChatScreen } from '../screens/admin/ReportChatScreen';
import { ReportsScreen } from '../screens/admin/ReportsScreen';
import { AuthCallbackScreen } from '../screens/AuthCallbackScreen';
import { BrandSplashScreen } from '../screens/BrandSplashScreen';
import { ComingSoonScreen } from '../screens/ComingSoonScreen';
import { CreateRideNavigator } from '../screens/createRide/CreateRideNavigator';
import { MyCommunitiesScreen } from '../screens/main/MyCommunitiesScreen';
import { CommunityRidesScreen } from '../screens/rides/CommunityRidesScreen';
import { JoinRequestScreen } from '../screens/rides/JoinRequestScreen';
import { CancelRideScreen } from '../screens/rides/CancelRideScreen';
import { LeaveRideScreen } from '../screens/rides/LeaveRideScreen';
import { RemoveRiderScreen } from '../screens/rides/RemoveRiderScreen';
import { EnterFareScreen } from '../screens/rides/EnterFareScreen';
import { FareSplitScreen } from '../screens/rides/FareSplitScreen';
import { NotificationsScreen } from '../screens/rides/NotificationsScreen';
import { PayShareScreen } from '../screens/rides/PayShareScreen';
import { PaymentHistoryScreen } from '../screens/rides/PaymentHistoryScreen';
import { LocationPickerScreen } from '../screens/location/LocationPickerScreen';
import { DeleteAccountScreen } from '../screens/main/DeleteAccountScreen';
import { PushNotificationsScreen } from '../screens/main/PushNotificationsScreen';
import { ContactDetailsScreen } from '../screens/main/ContactDetailsScreen';
import { PhoneNumberScreen } from '../screens/main/PhoneNumberScreen';
import { UpiIdScreen } from '../screens/main/UpiIdScreen';
import { PaymentReviewScreen } from '../screens/rides/PaymentReviewScreen';
import { PaymentQrScreen } from '../screens/rides/PaymentQrScreen';
import { MeterPayScreen } from '../screens/rides/MeterPayScreen';
import { MeterRideScreen } from '../screens/rides/MeterRideScreen';
import { MeterStopScreen } from '../screens/rides/MeterStopScreen';
import { RidePaymentScreen } from '../screens/rides/RidePaymentScreen';
import { SettlementScreen } from '../screens/rides/SettlementScreen';
import { RideChatScreen } from '../screens/rides/RideChatScreen';
import { RideLobbyScreen } from '../screens/rides/RideLobbyScreen';
import { RideRequestsScreen } from '../screens/rides/RideRequestsScreen';
import { StartRideScreen } from '../screens/rides/StartRideScreen';
import { WithdrawRequestScreen } from '../screens/rides/WithdrawRequestScreen';
import { RideDetailScreen } from '../screens/rides/RideDetailScreen';
import { RidePostedScreen } from '../screens/rides/RidePostedScreen';
import { SignInFailedScreen } from '../screens/onboarding/SignInFailedScreen';
import { SignInScreen } from '../screens/onboarding/SignInScreen';
import { CommunitySelectionScreen } from '../screens/setup/CommunitySelectionScreen';
import { ProfileSetupScreen } from '../screens/setup/ProfileSetupScreen';
import { SetupCompleteScreen } from '../screens/setup/SetupCompleteScreen';
import { AccountErrorScreen, ConfigErrorScreen } from '../screens/SystemStateScreens';
import { colors } from '../theme';
import { MainTabs } from './MainTabs';
import { resolveRootArea } from './rootArea';
import type { OnboardingStackParamList, RootStackParamList, SetupStackParamList } from './types';

const Root = createNativeStackNavigator<RootStackParamList>();
const Onboarding = createNativeStackNavigator<OnboardingStackParamList>();
const Setup = createNativeStackNavigator<SetupStackParamList>();

const screenOptions = {
  headerShown: false,
  contentStyle: { backgroundColor: colors.surface },
} as const;

function OnboardingNavigator() {
  return (
    <Onboarding.Navigator screenOptions={screenOptions}>
      <Onboarding.Screen name="SignIn" component={SignInScreen} />
      <Onboarding.Screen name="SignInFailed" component={SignInFailedScreen} />
    </Onboarding.Navigator>
  );
}

/** Setup always resumes at profile setup, which shows anything already saved (VROAM-25). */
function SetupNavigator() {
  return (
    <Setup.Navigator screenOptions={screenOptions} initialRouteName="ProfileSetup">
      <Setup.Screen name="ProfileSetup" component={ProfileSetupScreen} />
      <Setup.Screen name="CommunitySelection" component={CommunitySelectionScreen} />
      <Setup.Screen name="SetupComplete" component={SetupCompleteScreen} />
    </Setup.Navigator>
  );
}

/**
 * Mounts exactly one area at a time based on the session and onboarding state:
 * routes of other areas don't exist, so Android back can't cross between them and no
 * signed-in screen can render without a session.
 */
export function RootNavigator() {
  const { state: authState } = useAuth();
  const { state: onboardingState } = useOnboarding();
  const area = resolveRootArea(authState, onboardingState);

  return (
    <>
      <Root.Navigator screenOptions={screenOptions}>
        {area.kind === 'loading' ? (
          <Root.Screen name="Loading" component={BrandSplashScreen} />
        ) : area.kind === 'misconfigured' ? (
          <Root.Screen name="ConfigError" component={ConfigErrorScreen} />
        ) : area.kind === 'signedOut' ? (
          <Root.Group>
            <Root.Screen name="Onboarding" component={OnboardingNavigator} />
            <Root.Screen name="AuthCallback" component={AuthCallbackScreen} />
          </Root.Group>
        ) : area.kind === 'accountError' ? (
          <Root.Screen name="AccountError" component={AccountErrorScreen} />
        ) : area.kind === 'setup' ? (
          <Root.Screen name="Setup" component={SetupNavigator} />
        ) : (
          <Root.Group>
            <Root.Screen name="Main" component={MainTabs} />
            <Root.Screen name="Communities" component={MyCommunitiesScreen} />
            <Root.Screen name="CreateRide" component={CreateRideNavigator} />
            <Root.Screen name="RidePosted" component={RidePostedScreen} />
            <Root.Screen name="CommunityRides" component={CommunityRidesScreen} />
            <Root.Screen name="RideDetail" component={RideDetailScreen} />
            <Root.Screen name="JoinRequest" component={JoinRequestScreen} />
            <Root.Screen name="WithdrawRequest" component={WithdrawRequestScreen} />
            <Root.Screen name="RideRequests" component={RideRequestsScreen} />
            <Root.Screen name="RideLobby" component={RideLobbyScreen} />
            <Root.Screen name="RideChat" component={RideChatScreen} />
            <Root.Screen name="StartRide" component={StartRideScreen} />
            <Root.Screen name="EnterFare" component={EnterFareScreen} />
            <Root.Screen name="FareSplit" component={FareSplitScreen} />
            <Root.Screen name="MeterRide" component={MeterRideScreen} />
            <Root.Screen name="MeterStop" component={MeterStopScreen} />
            <Root.Screen name="MeterPay" component={MeterPayScreen} />
            <Root.Screen name="RidePayment" component={RidePaymentScreen} />
            <Root.Screen name="PayShare" component={PayShareScreen} />
            <Root.Screen name="Settlement" component={SettlementScreen} />
            <Root.Screen name="PaymentQr" component={PaymentQrScreen} />
            <Root.Screen name="PaymentReview" component={PaymentReviewScreen} />
            <Root.Screen name="LeaveRide" component={LeaveRideScreen} />
            <Root.Screen name="RemoveRider" component={RemoveRiderScreen} />
            <Root.Screen name="CancelRide" component={CancelRideScreen} />
            <Root.Screen name="Notifications" component={NotificationsScreen} />
            <Root.Screen name="PaymentHistory" component={PaymentHistoryScreen} />
            <Root.Screen name="UpiId" component={UpiIdScreen} />
            <Root.Screen name="PhoneNumber" component={PhoneNumberScreen} />
            <Root.Screen name="ContactDetails" component={ContactDetailsScreen} />
            <Root.Screen name="PushNotifications" component={PushNotificationsScreen} />
            <Root.Screen name="Admin" component={AdminHomeScreen} />
            <Root.Screen name="AdminMembershipRequests" component={MembershipRequestsScreen} />
            <Root.Screen name="AdminReports" component={ReportsScreen} />
            <Root.Screen name="AdminReportChat" component={ReportChatScreen} />
            <Root.Screen name="AdminCommunities" component={AdminCommunitiesScreen} />
            <Root.Screen name="AdminCommunityForm" component={AdminCommunityFormScreen} />
            <Root.Screen name="AdminUsers" component={AdminUsersScreen} />
            <Root.Screen name="AdminAuditLog" component={AuditLogScreen} />
            <Root.Screen name="DeleteAccount" component={DeleteAccountScreen} />
            <Root.Screen name="LocationPicker" component={LocationPickerScreen} />
            <Root.Screen name="ComingSoon" component={ComingSoonScreen} />
          </Root.Group>
        )}
      </Root.Navigator>
      {/* New notifications and chat messages while the app is open (VROAM-25). */}
      {area.kind === 'main' ? <LiveBannerHost /> : null}
    </>
  );
}
