import { useState } from 'react';

import { TextField } from '../../components';
import { UpiIdInput } from '../upi/UpiIdInput';
import {
  draftFromSavedUpiId,
  validateRequiredUpiIdDraft,
  type UpiIdDraft,
  type UpiIdErrors,
} from '../upi/upiId';

import { normalizeIndianPhone, phoneForInput } from './validation';

/** A checked phone number (E.164) and UPI ID, ready to save. */
export interface ContactDetailsValues {
  phone: string;
  upiId: string;
}

/**
 * State for the required phone number and UPI ID (VROAM-25), used by profile setup and by the
 * "add your details" screen. Starts from anything already saved, keeps what is typed when a
 * save fails, and checks the format only: nothing here verifies the number or the UPI ID.
 */
export function useContactDetailsForm(saved: { phone: string | null; upiId: string | null }) {
  const [phone, setPhone] = useState(() => phoneForInput(saved.phone));
  const [upiDraft, setUpiDraft] = useState<UpiIdDraft>(() => draftFromSavedUpiId(saved.upiId));
  const [phoneError, setPhoneError] = useState<string | undefined>();
  const [upiErrors, setUpiErrors] = useState<UpiIdErrors>({});
  const [matched, setMatched] = useState<string | undefined>();

  /** Shows a message under each field that needs one; returns the values when both are valid. */
  const validate = (): ContactDetailsValues | null => {
    const phoneResult = normalizeIndianPhone(phone);
    const upiResult = validateRequiredUpiIdDraft(upiDraft);
    setPhoneError(phoneResult.ok ? undefined : phoneResult.message);
    setUpiDraft(upiResult.draft);
    setMatched(upiResult.matched);
    setUpiErrors(upiResult.ok ? {} : upiResult.errors);
    return phoneResult.ok && upiResult.ok
      ? { phone: phoneResult.value, upiId: upiResult.value }
      : null;
  };

  return {
    validate,
    setPhoneError,
    fields: {
      phone,
      onPhoneChange: (text: string) => {
        setPhone(text);
        setPhoneError(undefined);
      },
      phoneError,
      upiDraft,
      onUpiChange: (next: UpiIdDraft) => {
        setUpiDraft(next);
        setUpiErrors({});
        setMatched(undefined);
      },
      upiErrors,
      matched,
    },
  };
}

export type ContactDetailsFieldsState = ReturnType<typeof useContactDetailsForm>['fields'];

export interface ContactDetailsFieldsProps extends ContactDetailsFieldsState {
  editable: boolean;
  onSubmit: () => void;
}

/** The required phone number and UPI ID fields, each with its message underneath. */
export function ContactDetailsFields({
  phone,
  onPhoneChange,
  phoneError,
  upiDraft,
  onUpiChange,
  upiErrors,
  matched,
  editable,
  onSubmit,
}: ContactDetailsFieldsProps) {
  return (
    <>
      <TextField
        label="Phone number"
        value={phone}
        onChangeText={onPhoneChange}
        error={phoneError}
        helperText="+91 · For ride coordination. This number is not verified."
        keyboardType="phone-pad"
        autoComplete="tel"
        textContentType="telephoneNumber"
        placeholder="98765 43210"
        maxLength={16}
        editable={editable}
        returnKeyType="next"
        testID="contact-phone"
      />
      <UpiIdInput
        label="UPI ID"
        draft={upiDraft}
        onChange={onUpiChange}
        errors={upiErrors}
        matchedHandle={matched}
        editable={editable}
        onSubmitEditing={onSubmit}
      />
    </>
  );
}
