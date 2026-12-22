/** Instant account self-deletion (VROAM-14, changelog 014; flow in docs/ACCOUNT_DELETION.md). */

/** What a user must finish before their account can be deleted (account_deletion_blockers). */
export type DeletionBlocker = 'ride_creator' | 'ride_rider' | 'payment_payer' | 'payment_receiver';

export interface MyAccountDeletion {
  /** What blocks deleting right now; empty when the user can delete. */
  blockers: DeletionBlocker[];
  /** Admin and moderator accounts belong to the app owners and can't be deleted. */
  isAdmin: boolean;
}

const deletionBlockers: readonly DeletionBlocker[] = [
  'ride_creator',
  'ride_rider',
  'payment_payer',
  'payment_receiver',
];

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const isBlocker = (value: unknown): value is DeletionBlocker =>
  typeof value === 'string' && (deletionBlockers as readonly string[]).includes(value);

/** The comma-separated HINT of a VRD02 refusal; unknown codes are ignored. */
export function parseBlockerHint(hint: string | null | undefined): DeletionBlocker[] {
  if (!hint) return [];
  return hint
    .split(',')
    .map((code) => code.trim())
    .filter(isBlocker);
}

/** Validates the get_my_account_deletion row; unknown blocker codes make it invalid. Exported for tests. */
export function parseMyAccountDeletion(row: unknown): MyAccountDeletion | null {
  const r = asRecord(row);
  if (!r || !Array.isArray(r.blockers) || typeof r.is_admin !== 'boolean') return null;
  const blockers: DeletionBlocker[] = [];
  for (const item of r.blockers) {
    if (!isBlocker(item)) return null;
    blockers.push(item);
  }
  return { blockers, isAdmin: r.is_admin };
}

/** What the user must do first, in their words. */
export const blockerCopy: Record<DeletionBlocker, string> = {
  ride_creator:
    'Finish the rides you created: cancel them before they start, or end them once every payment is confirmed.',
  ride_rider:
    'Leave the rides you’ve joined before they start, or wait until they reach the payment step.',
  payment_payer: 'Pay the shares you owe and ask the ride creator to confirm them.',
  payment_receiver: 'Confirm the payments riders have made to you.',
};

export const deletedItems: readonly string[] = [
  'Your name (shown as “Deleted user”) and profile photo',
  'Your phone number and UPI ID',
  'Your notifications, pending seat requests and community memberships',
  'Your sign-in details: your email address and the link to your Google account',
];

export const keptItems: readonly string[] = [
  'Rides you took part in, their fares and payment records, so other riders’ history stays correct. They show “Deleted user” instead of your name.',
  'A record of when your account was deleted',
];
