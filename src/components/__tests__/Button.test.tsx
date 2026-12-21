import { render, screen, userEvent } from '@testing-library/react-native';

import { Button } from '../Button';

describe('Button', () => {
  it('exposes an accessible button and calls onPress', async () => {
    const user = userEvent.setup();
    const onPress = jest.fn();
    await render(<Button label="Continue" onPress={onPress} />);

    await user.press(screen.getByRole('button', { name: 'Continue' }));

    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('is announced as disabled and ignores presses when disabled', async () => {
    const user = userEvent.setup();
    const onPress = jest.fn();
    await render(<Button label="Continue" onPress={onPress} disabled />);

    const button = screen.getByRole('button', { name: 'Continue' });
    expect(button).toBeDisabled();
    await user.press(button);

    expect(onPress).not.toHaveBeenCalled();
  });

  it('is busy and not pressable while loading', async () => {
    const user = userEvent.setup();
    const onPress = jest.fn();
    await render(<Button label="Post ride" onPress={onPress} loading />);

    const button = screen.getByRole('button', { name: 'Post ride' });
    expect(button).toBeBusy();
    await user.press(button);

    expect(onPress).not.toHaveBeenCalled();
  });
});
