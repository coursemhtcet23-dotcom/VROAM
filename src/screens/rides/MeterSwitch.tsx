import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, InfoPanel } from '../../components';
import type { FareFlow } from '../../features/rides/meter';
import type { RideError } from '../../features/rides/ridesRepository';
import { useRidesRepository } from '../../features/rides/RidesProvider';
import { spacing } from '../../theme';

const labels: Record<FareFlow, string> = {
  meter: 'Took an auto instead?',
  total: 'Fixed fare? Enter the total',
};

/**
 * The creator's one-tap switch between paying as people get off and one total fare. Possible
 * only until someone gets off; the database checks that.
 */
export function MeterSwitch({
  rideId,
  to,
  onSwitched,
}: {
  rideId: string;
  to: FareFlow;
  onSwitched: () => void;
}) {
  const repository = useRidesRepository();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RideError | null>(null);
  const inFlight = useRef(false);

  const change = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const result = await repository.setFareFlow(rideId, to);
    inFlight.current = false;
    setBusy(false);
    if (result.ok) onSwitched();
    else setError(result.error);
  };

  return (
    <View style={styles.switch}>
      <Button label={labels[to]} variant="tertiary" loading={busy} onPress={() => void change()} />
      {error ? <InfoPanel tone="danger" live title="Not changed" message={error.message} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({ switch: { gap: spacing.md } });
