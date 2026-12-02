/**
 * Android: the popup's second source for the keyboard height (1.5.0).
 *
 * React Native's keyboardDidShow can report the keyboard too short (seen on an
 * Android 13 emulator: 24 instead of 312, about 2 runs in 9). The popup then
 * asks the survey page for its visual viewport and works out the keyboard's top
 * edge itself. The numbers below are from that device's debug log.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  ANDROID_VIEWPORT_REPORT_SCRIPT,
  androidKeyboardHeight,
  isKeyboardHeightSuspect,
  REQUEST_VIEWPORT_REPORT_SCRIPT,
  VIEWPORT_REPORT_TYPE,
  measureKeyboardLift,
  parseViewportReport,
} from '../src/android-keyboard-overlap';

const report = (data: Record<string, unknown>) => JSON.stringify({ type: VIEWPORT_REPORT_TYPE, data });

describe('parseViewportReport', () => {
  it('reads a report from the injected script', () => {
    expect(parseViewportReport(report({ layoutHeight: 360, viewportHeight: 71.6, scale: 1 }))).toEqual({
      layoutHeight: 360,
      viewportHeight: 71.6,
      scale: 1,
    });
  });

  it('assumes no zoom when the scale is missing', () => {
    expect(parseViewportReport(report({ layoutHeight: 360, viewportHeight: 360 }))?.scale).toBe(1);
  });

  it('leaves the survey page’s own messages alone', () => {
    expect(parseViewportReport(JSON.stringify({ type: 'form:resize', data: { height: 300 } }))).toBeNull();
    expect(parseViewportReport(JSON.stringify({ type: 'form:close', formId: '', data: {} }))).toBeNull();
  });

  it('ignores malformed reports', () => {
    expect(parseViewportReport(undefined)).toBeNull();
    expect(parseViewportReport({ type: VIEWPORT_REPORT_TYPE })).toBeNull();
    expect(parseViewportReport('not json sdk:viewport')).toBeNull();
    expect(parseViewportReport(report({ layoutHeight: '360', viewportHeight: 72 }))).toBeNull();
    expect(parseViewportReport(JSON.stringify({ type: VIEWPORT_REPORT_TYPE }))).toBeNull();
    expect(parseViewportReport(JSON.stringify({ note: VIEWPORT_REPORT_TYPE }))).toBeNull();
  });
});

describe('measureKeyboardLift', () => {
  const windowHeight = 914.2857055664062;

  it('finds the keyboard’s top edge when it covers the web view (the Android 13 case)', () => {
    // React Native said 24; the popup sat at 506, 360 tall, and only 71.6 of it showed.
    const lift = measureKeyboardLift({ layoutHeight: 360, viewportHeight: 71.61904907226562, scale: 1 }, windowHeight, 506.28570556640625, 360);
    // 312.38 (the keyboard) + 24 (the navigation bar under it).
    expect(lift).toBeCloseTo(336.38, 1);
  });

  it('says nothing when the report is from before a resize (sizes don’t match)', () => {
    // The page measured a 300-tall web view; it is 360 now.
    expect(measureKeyboardLift({ layoutHeight: 300, viewportHeight: 12, scale: 1 }, windowHeight, 506.3, 360)).toBeNull();
  });

  it('says nothing when the web view is not covered', () => {
    expect(measureKeyboardLift({ layoutHeight: 360, viewportHeight: 360, scale: 1 }, windowHeight, 217.9, 360)).toBeNull();
    // Under 4 dp: rounding.
    expect(measureKeyboardLift({ layoutHeight: 360, viewportHeight: 357, scale: 1 }, windowHeight, 217.9, 360)).toBeNull();
  });

  it('says nothing while the page is pinch-zoomed', () => {
    expect(measureKeyboardLift({ layoutHeight: 360, viewportHeight: 71.6, scale: 1.5 }, windowHeight, 506.3, 360)).toBeNull();
  });

  it('rejects numbers that cannot be a keyboard', () => {
    // Keyboard top below the window.
    expect(measureKeyboardLift({ layoutHeight: 360, viewportHeight: 300, scale: 1 }, windowHeight, 700, 360)).toBeNull();
    // Keyboard taking more than 80% of the window.
    expect(measureKeyboardLift({ layoutHeight: 360, viewportHeight: 50, scale: 1 }, windowHeight, 40, 360)).toBeNull();
    // Missing sizes.
    expect(measureKeyboardLift({ layoutHeight: 0, viewportHeight: 50, scale: 1 }, windowHeight, 506, 360)).toBeNull();
    expect(measureKeyboardLift({ layoutHeight: 360, viewportHeight: 50, scale: 1 }, 0, 506, 360)).toBeNull();
    expect(measureKeyboardLift({ layoutHeight: 360, viewportHeight: 50, scale: 1 }, windowHeight, 506, 0)).toBeNull();
  });
});

describe('isKeyboardHeightSuspect', () => {
  it('flags heights too small for an on-screen keyboard', () => {
    expect(isKeyboardHeightSuspect(24)).toBe(true);
    expect(isKeyboardHeightSuspect(99)).toBe(true);
  });

  it('flags 0 and below (the keyboard measured before it cleared the navigation bar)', () => {
    expect(isKeyboardHeightSuspect(0)).toBe(true);
    expect(isKeyboardHeightSuspect(-24)).toBe(true);
  });

  it('trusts real keyboard heights', () => {
    expect(isKeyboardHeightSuspect(312.38)).toBe(false);
    expect(isKeyboardHeightSuspect(150)).toBe(false);
  });
});

describe('androidKeyboardHeight', () => {
  it('uses React Native’s height until something is measured', () => {
    expect(androidKeyboardHeight(312, 0, 24)).toBe(312);
  });

  it('takes the measured height when React Native’s is too short', () => {
    // Measured lift includes the 24 dp navigation bar under the keyboard.
    expect(androidKeyboardHeight(24, 336.38, 24)).toBeCloseTo(312.38, 2);
  });

  it('never goes below React Native’s height', () => {
    expect(androidKeyboardHeight(312, 200, 24)).toBe(312);
  });
});

describe('the injected scripts', () => {
  it('are plain JavaScript that ends in true (react-native-webview’s requirement)', () => {
    for (const js of [ANDROID_VIEWPORT_REPORT_SCRIPT, REQUEST_VIEWPORT_REPORT_SCRIPT]) {
      expect(() => new Function(js)).not.toThrow();
      expect(js.trim().endsWith('true;')).toBe(true);
    }
  });

  it('report the visual viewport, once per page however often they are injected', () => {
    const posted: string[] = [];
    const listeners: Array<() => void> = [];
    const window: any = {
      visualViewport: { height: 71.6, scale: 1, addEventListener: (_: string, fn: () => void) => listeners.push(fn) },
      ReactNativeWebView: { postMessage: (m: string) => posted.push(m) },
    };
    const document = { documentElement: { clientHeight: 360 } };
    const run = (js: string) => new Function('window', 'document', js)(window, document);
    run(ANDROID_VIEWPORT_REPORT_SCRIPT);
    run(ANDROID_VIEWPORT_REPORT_SCRIPT);
    expect(listeners).toHaveLength(1);
    run(REQUEST_VIEWPORT_REPORT_SCRIPT);
    expect(posted).toHaveLength(1);
    expect(parseViewportReport(posted[0])).toEqual({ layoutHeight: 360, viewportHeight: 71.6, scale: 1 });
  });

  it('report once the visual viewport has stopped changing for 120 ms', () => {
    vi.useFakeTimers();
    try {
      const posted: string[] = [];
      const listeners: Array<() => void> = [];
      const vv = { height: 360, scale: 1, addEventListener: (_: string, fn: () => void) => listeners.push(fn) };
      const window: any = { visualViewport: vv, ReactNativeWebView: { postMessage: (m: string) => posted.push(m) } };
      new Function('window', 'document', ANDROID_VIEWPORT_REPORT_SCRIPT)(window, { documentElement: { clientHeight: 360 } });
      // The keyboard slides in: the viewport shrinks in steps.
      for (const h of [300, 200, 100, 71.6]) {
        vv.height = h;
        listeners[0]();
        vi.advanceTimersByTime(50);
      }
      expect(posted).toHaveLength(0);
      vi.advanceTimersByTime(120);
      expect(posted).toHaveLength(1);
      expect(parseViewportReport(posted[0])?.viewportHeight).toBe(71.6);
    } finally {
      vi.useRealTimers();
    }
  });
});
