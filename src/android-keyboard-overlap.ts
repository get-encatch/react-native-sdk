/**
 * Android: a second source for the keyboard's height under the popup survey.
 *
 * React Native sends `keyboardDidShow` once, when the keyboard becomes visible,
 * with the keyboard's height measured at that moment. If the keyboard is still
 * sliding in, the height is too small (seen: 24 instead of 312) and is never
 * corrected, so the popup is lifted too little and the keyboard covers it.
 *
 * The survey page sees the keyboard too: the part of the web view it covers is
 * cut from the page's visual viewport. When React Native's height is
 * implausibly small (`isKeyboardHeightSuspect`), the popup asks the page for its
 * visual viewport, turns that into the keyboard's top edge on screen (see
 * `measureKeyboardLift`) and lifts itself at least that far.
 */

/**
 * React Native keyboard heights under this many dp are taken as measured too
 * early (the case seen is 24: only the navigation bar). Real on-screen
 * keyboards are 150 dp or more. Only then is the page's measurement used: the
 * page's visual viewport can lag behind when the popup moves without changing
 * size (seen on Android 15), so it isn't trusted over a plausible height.
 */
export const MIN_PLAUSIBLE_KEYBOARD_HEIGHT = 100;

/**
 * Whether React Native's height for a keyboard it says is showing is too small
 * to be the real keyboard. Includes 0 and below: React Native subtracts the
 * navigation bar from the keyboard's inset, so a keyboard measured early
 * enough comes out at 0 or negative. Only meaningful while the keyboard is up.
 */
export function isKeyboardHeightSuspect(height: number): boolean {
  return height < MIN_PLAUSIBLE_KEYBOARD_HEIGHT;
}

/** Message type the injected script posts. Not part of the survey page's protocol. */
export const VIEWPORT_REPORT_TYPE = 'sdk:viewport';

/**
 * Injected into the popup's web view on Android. Posts the layout viewport's
 * height and the visual viewport's height (both in CSS px) after the visual
 * viewport stops changing for 120 ms, and whenever
 * `REQUEST_VIEWPORT_REPORT_SCRIPT` asks. Safe to run more than once per page.
 */
export const ANDROID_VIEWPORT_REPORT_SCRIPT = `
(function () {
  if (window.__encatchViewportReport) return true;
  var vv = window.visualViewport;
  if (!vv || !window.ReactNativeWebView) return true;
  window.__encatchViewportReport = true;
  var timer = null;
  function report() {
    if (timer) clearTimeout(timer);
    timer = null;
    window.ReactNativeWebView.postMessage(JSON.stringify({
      type: '${VIEWPORT_REPORT_TYPE}',
      data: {
        layoutHeight: document.documentElement.clientHeight,
        viewportHeight: vv.height,
        scale: vv.scale
      }
    }));
  }
  vv.addEventListener('resize', function () {
    if (timer) clearTimeout(timer);
    timer = setTimeout(report, 120);
  });
  window.__encatchReportViewport = report;
  return true;
})();
true;
`;

/** Asks the injected script for a report now (if the script is loaded). */
export const REQUEST_VIEWPORT_REPORT_SCRIPT = `
if (typeof window.__encatchReportViewport === 'function') window.__encatchReportViewport();
true;
`;

export interface ViewportReport {
  /** Layout viewport height, CSS px (the whole web view). */
  layoutHeight: number;
  /** Visual viewport height, CSS px (the part of the web view not covered). */
  viewportHeight: number;
  /** Pinch-zoom scale of the visual viewport. */
  scale: number;
}

/**
 * Returns the report if `raw` is a viewport report from the injected script,
 * otherwise null (the message belongs to the survey page's protocol).
 */
export function parseViewportReport(raw: unknown): ViewportReport | null {
  if (typeof raw !== 'string' || !raw.includes(VIEWPORT_REPORT_TYPE)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const { type, data } = parsed as { type?: unknown; data?: Record<string, unknown> };
  if (type !== VIEWPORT_REPORT_TYPE || !data) return null;
  const { layoutHeight, viewportHeight, scale } = data;
  if (typeof layoutHeight !== 'number' || typeof viewportHeight !== 'number') return null;
  return {
    layoutHeight,
    viewportHeight,
    scale: typeof scale === 'number' ? scale : 1,
  };
}

/**
 * The distance from the bottom of the popup's window to the top of the
 * keyboard, in dp, worked out from a viewport report and where the web view
 * sits in the window. Null when the report says nothing about the keyboard:
 * the web view isn't covered, the page is pinch-zoomed, or the report doesn't
 * match the web view's current size (it was taken before a resize, or the page
 * isn't laid out at device width, so CSS px aren't dp).
 *
 * @param windowHeight Height of the popup's (edge-to-edge) window, dp.
 * @param viewTop Top of the web view, dp from the top of that window.
 * @param viewHeight Height of the web view, dp.
 */
export function measureKeyboardLift(
  report: ViewportReport,
  windowHeight: number,
  viewTop: number,
  viewHeight: number
): number | null {
  const { layoutHeight, viewportHeight, scale } = report;
  if (!(windowHeight > 0) || !(viewHeight > 0) || !(viewportHeight > 0)) return null;
  if (Math.abs(scale - 1) > 0.01) return null;
  // The layout viewport is the whole web view; at device width its CSS px are
  // dp, so it must match the measured height.
  if (Math.abs(layoutHeight - viewHeight) > 2) return null;
  // Less than 4 dp covered: rounding, not the keyboard.
  if (viewHeight - viewportHeight < 4) return null;
  const keyboardTop = viewTop + viewportHeight;
  const lift = windowHeight - keyboardTop;
  // The keyboard's top must be inside the window, and the keyboard can't take
  // more than 80% of it.
  if (lift <= 0 || lift > windowHeight * 0.8) return null;
  return lift;
}

/**
 * The keyboard height the popup lays out with on Android: React Native's,
 * unless a measured lift (window bottom to keyboard top, which includes the
 * bottom system-bar inset) shows the keyboard is taller. Never lower than
 * React Native's: a keyboard that gets shorter while open (emoji panel back to
 * letters) leaves a gap until it closes, rather than covering the popup.
 */
export function androidKeyboardHeight(
  reportedHeight: number,
  measuredLift: number,
  bottomInset: number
): number {
  return measuredLift > 0 ? Math.max(reportedHeight, measuredLift - bottomInset) : reportedHeight;
}
