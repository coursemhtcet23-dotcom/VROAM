import { render, screen, userEvent } from '@testing-library/react-native';

import { TextField } from '../TextField';

describe('TextField', () => {
  it('is reachable by its label and forwards typed text', async () => {
    const user = userEvent.setup();
    const onChangeText = jest.fn();
    await render(<TextField label="Meet point" onChangeText={onChangeText} />);

    await user.type(screen.getByLabelText('Meet point'), 'Gate 1');

    expect(onChangeText).toHaveBeenLastCalledWith('Gate 1');
  });

  it('shows and announces a validation error', async () => {
    await render(<TextField label="Phone number" error="Enter a 10-digit number" />);

    expect(screen.getByText('Enter a 10-digit number')).toBeOnTheScreen();
    expect(screen.getByLabelText('Phone number').props.accessibilityHint).toBe(
      'Error: Enter a 10-digit number',
    );
  });
});
