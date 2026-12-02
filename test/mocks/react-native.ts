import React from 'react';

type Listener = (state: string) => void;
const appStateListeners = new Set<Listener>();

export const AppState = {
  currentState: 'active',
  addEventListener(_type: string, listener: Listener) {
    appStateListeners.add(listener);
    return { remove: () => appStateListeners.delete(listener) };
  },
};

/** Test helper: simulate the app moving between background and foreground. */
export function __setAppState(state: string): void {
  AppState.currentState = state;
  for (const l of [...appStateListeners]) l(state);
}

export const Platform = {
  OS: 'ios',
  Version: '17.0',
  select<T>(spec: { ios?: T; default?: T }): T | undefined {
    return spec.ios ?? spec.default;
  },
};

type DimensionsListener = (e: { window: { width: number; height: number } }) => void;
const dimensionsListeners = new Set<DimensionsListener>();
export const Dimensions = {
  get: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
  addEventListener: (_type: 'change', fn: DimensionsListener) => {
    dimensionsListeners.add(fn);
    return { remove: () => dimensionsListeners.delete(fn) };
  },
};
/** Test helper: the window changes size (a rotation). */
export function __emitDimensions(window: { width: number; height: number }): void {
  for (const fn of [...dimensionsListeners]) fn({ window });
}

export const Linking = {
  openURL: async (_url: string) => {},
  canOpenURL: async (_url: string) => true,
};

// UI stand-ins: the published bundle (test/characterization) imports these at
// module level. Tests never render components.
const Noop = () => null;
/** Layout stand-in: renders its children (so nested components, e.g. a WebView, appear in the tree). */
const PassThrough = ({ children }: { children?: unknown }) => (children ?? null) as any;

type Box = [x: number, y: number, width: number, height: number];
let measureInWindowImpl: (props: Record<string, unknown>) => Box = () => [0, 0, 0, 0];
/** Test helper: what `measureInWindow` reports for a View, from its props. */
export function __setMeasureInWindow(fn: (props: Record<string, unknown>) => Box): void {
  measureInWindowImpl = fn;
}
let deferredMeasures: Array<() => void> | null = null;
/**
 * Test helper: while on, `measureInWindow` callbacks wait for
 * `__flushMeasureInWindow` (on a device they arrive a frame or more later).
 */
export function __deferMeasureInWindow(on: boolean): void {
  deferredMeasures = on ? [] : null;
}
/** Test helper: runs the waiting `measureInWindow` callbacks, including any they start. */
export function __flushMeasureInWindow(): void {
  while (deferredMeasures && deferredMeasures.length > 0) deferredMeasures.shift()!();
}
/** Layout stand-in with a ref that can `measureInWindow` (see __setMeasureInWindow). */
const MeasurableView = React.forwardRef(function MeasurableView(props: Record<string, unknown>, ref) {
  const propsRef = React.useRef(props);
  propsRef.current = props;
  React.useImperativeHandle(ref, () => ({
    measureInWindow: (cb: (...box: Box) => void) => {
      const run = () => cb(...measureInWindowImpl(propsRef.current));
      if (deferredMeasures) deferredMeasures.push(run);
      else run();
    },
  }));
  return ((props.children as unknown) ?? null) as any;
});
export const View = MeasurableView;
export const Text = PassThrough;
export const Pressable = PassThrough;
export const Modal = PassThrough;
export const ActivityIndicator = Noop;
export const KeyboardAvoidingView = PassThrough;
export const StatusBar = { currentHeight: 0 };
export const StyleSheet = {
  create: <T,>(styles: T): T => styles,
  flatten: (s: unknown) => s,
  absoluteFill: {},
  absoluteFillObject: {},
  hairlineWidth: 1,
};
class AnimatedValue {
  constructor(public value: number) {}
  setValue(v: number) { this.value = v; }
  stopAnimation() {}
  interpolate() { return this; }
}
const anim = () => ({ start: (cb?: () => void) => cb?.(), stop() {} });
export const Animated = {
  Value: AnimatedValue,
  View: MeasurableView,
  Text: PassThrough,
  timing: anim,
  spring: anim,
  parallel: anim,
  sequence: anim,
  loop: anim,
  delay: anim,
  stagger: anim,
  event: () => () => {},
  add: (a: unknown) => a,
  multiply: (a: unknown) => a,
  createAnimatedComponent: <T,>(c: T): T => c,
};
export const Easing = {
  linear: (t: number) => t,
  ease: (t: number) => t,
  in: (f: unknown) => f,
  out: (f: unknown) => f,
  inOut: (f: unknown) => f,
  bezier: () => (t: number) => t,
  cubic: (t: number) => t,
};
type KeyboardListener = (e: { endCoordinates: { height: number; screenY: number } }) => void;
const keyboardListeners = new Map<string, Set<KeyboardListener>>();
export const Keyboard = {
  addListener(type: string, listener: KeyboardListener) {
    if (!keyboardListeners.has(type)) keyboardListeners.set(type, new Set());
    keyboardListeners.get(type)!.add(listener);
    return { remove: () => keyboardListeners.get(type)?.delete(listener) };
  },
  dismiss() {},
};
/** Test helper: the keyboard shows with `height`, or hides (height 0). */
export function __emitKeyboard(type: 'keyboardDidShow' | 'keyboardDidHide', height = 0): void {
  for (const l of [...(keyboardListeners.get(type) ?? [])]) l({ endCoordinates: { height, screenY: 0 } });
}
export const BackHandler = { addEventListener: () => ({ remove() {} }) };
export const useWindowDimensions = () => Dimensions.get();
export const Appearance = {
  getColorScheme: () => 'light' as const,
  addChangeListener: () => ({ remove() {} }),
};
export const useColorScheme = () => 'light' as const;
export const PixelRatio = { get: () => 3, roundToNearestPixel: (n: number) => n, getFontScale: () => 1 };
export const I18nManager = { isRTL: false };
