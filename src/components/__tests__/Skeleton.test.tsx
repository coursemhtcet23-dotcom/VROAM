import { act, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Animated, Dimensions } from 'react-native';

import { sizes, typography } from '../../theme';
import { Skeleton } from '../Skeleton';
import { SKELETON_DELAY_MS, SkeletonArea } from '../SkeletonArea';
import {
  FormSkeleton,
  ListSkeleton,
  PaymentSkeleton,
  RideDetailSkeleton,
  type ListSkeletonRow,
} from '../SkeletonLayouts';

type ReduceMotionListener = (enabled: boolean) => void;

const loop = { start: jest.fn(), stop: jest.fn(), reset: jest.fn() };
let reduceMotionListener: ReduceMotionListener | undefined;

beforeEach(() => {
  jest.useFakeTimers();
  loop.start.mockClear();
  loop.stop.mockClear();
  jest.spyOn(Animated, 'loop').mockReturnValue(loop);
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  reduceMotionListener = undefined;
  const addListener = (event: string, listener: ReduceMotionListener) => {
    if (event === 'reduceMotionChanged') reduceMotionListener = listener;
    return { remove: jest.fn() };
  };
  jest
    .spyOn(AccessibilityInfo, 'addEventListener')
    .mockImplementation(addListener as unknown as typeof AccessibilityInfo.addEventListener);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const area = (children = <ListSkeleton row="community" testID="list" />) => (
  <SkeletonArea label="Loading rides…" testID="area">
    {children}
  </SkeletonArea>
);

async function renderArea(children?: React.ReactElement) {
  const view = await render(area(children));
  // Lets the reduce motion check resolve.
  await act(async () => undefined);
  return view;
}

interface HostNode {
  type: string;
  props: Record<string, unknown>;
  children: (HostNode | string)[] | null;
}

/** Every host element on screen, hidden ones included. */
function hostNodes(): HostNode[] {
  const out: HostNode[] = [];
  const walk = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== 'object') return;
    const host = node as HostNode;
    out.push(host);
    host.children?.forEach(walk);
  };
  walk(screen.toJSON());
  return out;
}

const passDelay = () =>
  act(async () => {
    jest.advanceTimersByTime(SKELETON_DELAY_MS);
  });

describe('SkeletonArea', () => {
  it('announces the loading label at once as one busy progress element', async () => {
    await renderArea();
    const busy = screen.getByLabelText('Loading rides…');
    expect(busy).toHaveProp('accessibilityRole', 'progressbar');
    expect(busy).toHaveProp('accessibilityState', { busy: true });
    expect(busy).toHaveProp('accessibilityLiveRegion', 'polite');
    // The label is for screen readers only; nothing reads 'Loading' on screen.
    expect(screen.queryByText('Loading rides…')).toBeNull();
  });

  it('shows no shapes for fast loads, then shapes after the delay', async () => {
    await renderArea();
    await act(async () => {
      jest.advanceTimersByTime(SKELETON_DELAY_MS - 1);
    });
    expect(screen.queryByTestId('area-shapes', { includeHiddenElements: true })).toBeNull();
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(screen.getByTestId('area-shapes', { includeHiddenElements: true })).toBeTruthy();
  });

  it('never shows shapes when the content arrives before the delay', async () => {
    const view = await renderArea();
    await act(async () => {
      jest.advanceTimersByTime(SKELETON_DELAY_MS * 0.75);
    });
    expect(screen.queryByTestId('area-shapes', { includeHiddenElements: true })).toBeNull();
    // The content replaces the area here; nothing may appear or animate afterwards.
    await view.unmount();
    await passDelay();
    expect(loop.start).not.toHaveBeenCalled();
  });

  it('hides the shapes from screen readers and makes nothing tappable or focusable', async () => {
    await renderArea(
      <>
        <RideDetailSkeleton members={2} />
        <ListSkeleton row="request" />
      </>,
    );
    await passDelay();
    const shapes = screen.getByTestId('area-shapes', { includeHiddenElements: true });
    expect(shapes).toHaveProp('accessibilityElementsHidden', true);
    expect(shapes).toHaveProp('importantForAccessibility', 'no-hide-descendants');
    expect(shapes).toHaveProp('pointerEvents', 'none');
    // Hidden from the accessibility tree: no element inside can be found by role or label.
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    const focusable = hostNodes().filter((node) => node.props.accessible === true);
    expect(focusable).toHaveLength(1);
    const pressable = hostNodes().filter(
      (node) => typeof node.props.onPress === 'function' || node.props.onClick !== undefined,
    );
    expect(pressable).toHaveLength(0);
  });

  it('pulses once the shapes appear and stops the pulse when removed', async () => {
    const view = await renderArea();
    expect(loop.start).not.toHaveBeenCalled();
    await passDelay();
    expect(Animated.loop).toHaveBeenCalledTimes(1);
    expect(loop.start).toHaveBeenCalledTimes(1);
    await view.unmount();
    expect(loop.stop).toHaveBeenCalledTimes(1);
  });

  it('shares one pulse across every shape in the area', async () => {
    await renderArea(
      <>
        <ListSkeleton row="ride" count={3} heading />
        <PaymentSkeleton />
      </>,
    );
    await passDelay();
    expect(Animated.loop).toHaveBeenCalledTimes(1);
  });

  it('does not pulse while reduce motion is on, and follows the setting', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    await renderArea();
    await passDelay();
    expect(screen.getByTestId('area-shapes', { includeHiddenElements: true })).toBeTruthy();
    expect(loop.start).not.toHaveBeenCalled();

    await act(async () => reduceMotionListener?.(false));
    expect(loop.start).toHaveBeenCalledTimes(1);
    await act(async () => reduceMotionListener?.(true));
    expect(loop.stop).toHaveBeenCalledTimes(1);
  });
});

describe('skeleton layouts', () => {
  it.each<[ListSkeletonRow, number]>([
    ['community', 3],
    ['communitySelect', 4],
    ['audience', 3],
    ['ride', 2],
    ['rideHistory', 4],
    ['notification', 5],
    ['request', 2],
    ['text', 4],
  ])('shows the requested number of %s rows', async (row, count) => {
    await renderArea(<ListSkeleton row={row} count={count} testID="list" />);
    await passDelay();
    expect(screen.getAllByTestId('list-row', { includeHiddenElements: true })).toHaveLength(count);
  });

  it('never contains text, so no sample names, places or amounts', async () => {
    await renderArea(
      <>
        <RideDetailSkeleton members={3} />
        <PaymentSkeleton rows={4} />
        <FormSkeleton fields={2} />
        <ListSkeleton row="ride" heading />
      </>,
    );
    await passDelay();
    const text = hostNodes().filter((node) => node.type === 'Text');
    expect(text).toHaveLength(0);
  });

  it.each([
    [2, 2],
    [0, 0],
  ])('a form with %i fields shows %i input boxes', async (fields, boxes) => {
    await renderArea(<FormSkeleton fields={fields} lines={6} />);
    await passDelay();
    const inputBoxes = hostNodes().filter((node) =>
      [node.props.style]
        .flat(3)
        .some((s) => (s as { height?: number } | undefined)?.height === sizes.minTouchTarget),
    );
    expect(inputBoxes).toHaveLength(boxes);
  });

  it('gives a text line the height of its text style at the phone’s font size', async () => {
    // Jest's window reports a font scale (2 by default), like large text on a phone.
    const { fontScale } = Dimensions.get('window');
    expect(fontScale).toBeGreaterThan(1);
    await render(<Skeleton shape="line" variant="title" width="50%" />);
    const heights = hostNodes().flatMap((node) =>
      [node.props.style].flat(3).map((s) => (s as { height?: number } | undefined)?.height),
    );
    expect(heights).toContain(typography.title.lineHeight * fontScale);
  });
});
