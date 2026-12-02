/**
 * A survey closed with its X before the final submit is a dismissal (1.4.4).
 *
 * Rule agreed for 1.4.4:
 * - Closed before the final submit (including after partial submits on a multi-page
 *   form) → for an identified user, send the `form:dismissed` survey event and the
 *   `dismiss-form` request, and emit the app's `form:dismissed` event.
 * - Closed on the thank-you page (after the final submit or `form:complete`),
 *   "remind me later" and call-to-action buttons → not a dismissal. "Remind me later"
 *   sends its own form:remindmelater survey event for an identified user.
 * - Visitors → the `dismiss-form` request and the app's `form:dismissed` event, but no
 *   survey event (the server rejects survey events from visitors) — as the web SDK
 *   does (1.4.5; 1.4.4 sent nothing, so the server kept offering the survey).
 *
 * Renders the real form views and feeds them the survey page's messages through
 * the (stub) WebView's onMessage prop.
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_API_KEY, DEFAULT_FORM_ID, SECOND_FORM_ID } from '../examples/mock-api/src';
import { installMock, type InstalledMock } from './helpers';

const h = React.createElement;
const nodeRequire = createRequire(import.meta.url);
const REACT_NAVIGATION_LOADER = path.join(path.resolve(__dirname, '..'), 'optional/react-navigation-native.js');
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
// These tests render the real form views; under a full parallel run the first render can take a few seconds.
vi.setConfig({ testTimeout: 20_000 });

async function load() {
  nodeRequire.cache[REACT_NAVIGATION_LOADER] = {
    id: REACT_NAVIGATION_LOADER,
    filename: REACT_NAVIGATION_LOADER,
    loaded: true,
    exports: { useIsFocused: () => true, useNavigationState: () => null },
  } as any;
  vi.resetModules();
  const { create, act } = await import('react-test-renderer');
  const { EncatchInlineForm } = await import('../src/EncatchInlineForm');
  const { EncatchWebView } = await import('../src/EncatchWebView');
  const { Encatch } = await import('../src/encatch');
  const WebViewModule = await import('react-native-webview');
  const { WebView } = WebViewModule;
  const ReactNative = await import('react-native');
  return { create, act, EncatchInlineForm, EncatchWebView, Encatch, WebView, WebViewModule, ReactNative };
}

/** Renders a form view, optionally identifies a user, and returns helpers to drive the survey page. */
async function setup(
  server: InstalledMock,
  opts: { view: 'inline' | 'modal'; user?: string; platform?: 'ios' | 'android' }
) {
  const l = await load();
  // The react-native stub is re-created by load(); its Platform.OS starts as 'ios'.
  if (opts.platform) (l.ReactNative.Platform as { OS: string }).OS = opts.platform;
  await l.Encatch.init(DEFAULT_API_KEY, { apiBaseUrl: 'http://mock.local', appPackageId: 'com.example.test' });
  const appEvents: string[] = [];
  const appEventPayloads: Array<{ type: string; formId?: string }> = [];
  l.Encatch.on((type: string, payload: { formId?: string }) => {
    appEvents.push(type);
    appEventPayloads.push({ type, formId: payload.formId });
  });

  let root: any;
  await l.act(async () => {
    root = l.create(opts.view === 'inline' ? h(l.EncatchInlineForm, { formId: DEFAULT_FORM_ID }) : h(l.EncatchWebView));
  });
  const settle = (ms = 150) => l.act(async () => wait(ms));

  if (opts.user) {
    await l.act(async () => {
      l.Encatch.identifyUser(opts.user!).catch(() => {});
    });
    await settle(300);
  }

  /** Opens a survey (manual show) and waits until its WebView is on screen. */
  const show = async (formId = DEFAULT_FORM_ID) => {
    await l.act(async () => {
      l.Encatch.showForm(formId).catch(() => {});
    });
    await settle(300);
    expect(root.root.findAllByType(l.WebView).length).toBe(1);
  };

  /**
   * Delivers one message from the survey page, as the WebView would. form:close is
   * sent exactly as the real page sends it (schema-definition react-native-sdk-form
   * +page.svelte): `{ formId, hasThankYouScreen }`, with no feedbackConfigurationId,
   * and the page's formId may be empty.
   */
  const page = async (
    type: string,
    data: Record<string, unknown> = {},
    formId = DEFAULT_FORM_ID,
    opts: { emptyIds?: boolean } = {}
  ) => {
    const webView = root.root.findAllByType(l.WebView)[0];
    if (!webView) throw new Error(`no WebView on screen for ${type}`);
    const message =
      type === 'form:close'
        ? { type, formId: '', data: { formId: '', hasThankYouScreen: false, ...data } }
        : opts.emptyIds
          ? // As the real page can send them: empty formId, no feedbackConfigurationId.
            { type, formId: '', data }
          : { type, formId, data: { feedbackConfigurationId: formId, ...data } };
    await l.act(async () => {
      await webView.props.onMessage({ nativeEvent: { data: JSON.stringify(message) } });
    });
    await settle();
  };

  const dismissedEvents = () => server.of('track-event').filter((r) => r.body.eventName === 'form:dismissed');
  return {
    ...l,
    show,
    page,
    settle,
    appEvents,
    appEventPayloads,
    dismissedEvents,
    dismissRequests: () => server.of('dismiss-form'),
    /** The survey's WebView on screen, if any. */
    webView: () => root.root.findAllByType(l.WebView)[0],
    /** The modal's bottom padding: how far it is lifted above the window's bottom. */
    lift: () =>
      root.root
        .findAll((n: any) => typeof n.props.style?.paddingBottom === 'number' && n.props.style?.justifyContent !== undefined)[0]
        ?.props.style.paddingBottom,
    finish: async () => {
      l.Encatch.stop();
      await l.act(async () => root.unmount());
    },
  };
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  delete nodeRequire.cache[REACT_NAVIGATION_LOADER];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('closing a survey with its X', () => {
  for (const view of ['modal', 'inline'] as const) {
    it(`${view}: before submitting is a dismissal for an identified user`, async () => {
      const server = installMock({ scenario: { latencyMs: 0 } });
      const r = await setup(server, { view, user: 'alice' });
      await r.show();
      await r.page('form:answered');

      await r.page('form:close');

      expect(r.dismissedEvents()).toHaveLength(1);
      expect(r.dismissedEvents()[0].body.feedbackConfigurationId).toBe(DEFAULT_FORM_ID);
      expect(r.dismissRequests()).toHaveLength(1);
      expect(r.dismissRequests()[0].body.formConfigurationId).toBe(DEFAULT_FORM_ID);
      expect(r.dismissRequests()[0].headers['x-user-name']).toBe('alice');
      expect(r.appEvents.filter((t) => t === 'form:dismissed')).toHaveLength(1);
      await r.finish();
    });
  }

  it('after partial submits on a multi-page form (not the final submit) is a dismissal', async () => {
    const server = installMock({ scenario: { latencyMs: 0 } });
    const r = await setup(server, { view: 'modal', user: 'alice' });
    await r.show();
    await r.page('form:submit', { isPartialSubmit: true, response: {} });

    await r.page('form:close');

    expect(r.dismissedEvents()).toHaveLength(1);
    expect(r.dismissRequests()).toHaveLength(1);
    await r.finish();
  });

  it('on the thank-you page, after the final submit, is not a dismissal', async () => {
    const server = installMock({ scenario: { latencyMs: 0 } });
    const r = await setup(server, { view: 'modal', user: 'alice' });
    await r.show();
    await r.page('form:submit', { isPartialSubmit: false, response: {} });

    await r.page('form:close');

    expect(r.dismissedEvents()).toHaveLength(0);
    expect(r.dismissRequests()).toHaveLength(0);
    expect(r.appEvents).not.toContain('form:dismissed');
    await r.finish();
  });

  it('after form:complete is not a dismissal', async () => {
    const server = installMock({ scenario: { latencyMs: 0 } });
    const r = await setup(server, { view: 'inline', user: 'alice' });
    await r.show();

    // form:complete closes the form itself; no form:close follows.
    await r.page('form:complete');

    expect(r.dismissRequests()).toHaveLength(0);
    expect(r.dismissedEvents()).toHaveLength(0);
    await r.finish();
  });

  it('"remind me later" is not a dismissal; it sends form:remindmelater for an identified user', async () => {
    const server = installMock({ scenario: { latencyMs: 0 } });
    const r = await setup(server, { view: 'modal', user: 'alice' });
    await r.show();

    // As the page sends it: empty formId, no feedbackConfigurationId.
    await r.page('form:remindmelater', {}, DEFAULT_FORM_ID, { emptyIds: true });

    expect(r.dismissedEvents()).toHaveLength(0);
    expect(r.dismissRequests()).toHaveLength(0);
    const remind = server.of('track-event').filter((x) => x.body.eventName === 'form:remindmelater');
    expect(remind).toHaveLength(1);
    expect(remind[0].body.feedbackConfigurationId).toBe(DEFAULT_FORM_ID);
    expect(remind[0].headers['x-user-name']).toBe('alice');
    expect(r.appEventPayloads.find((e) => e.type === 'form:remindmelater')?.formId).toBe(DEFAULT_FORM_ID);
    await r.finish();
  });

  it('"remind me later" from a visitor sends nothing', async () => {
    const server = installMock({ scenario: { latencyMs: 0 } });
    const r = await setup(server, { view: 'inline' });
    await r.show();

    await r.page('form:remindmelater', {}, DEFAULT_FORM_ID, { emptyIds: true });

    expect(server.of('track-event').filter((x) => x.body.eventName === 'form:remindmelater')).toHaveLength(0);
    expect(server.requests.filter((x) => x.status >= 400)).toHaveLength(0);
    await r.finish();
  });

  it('a call-to-action that closes the form is not a dismissal', async () => {
    const server = installMock({ scenario: { latencyMs: 0 } });
    const r = await setup(server, { view: 'modal', user: 'alice' });
    await r.show();

    await r.page('form:ctaTriggered', { action: 'app_navigate', url: '/home' });

    expect(r.dismissedEvents()).toHaveLength(0);
    expect(r.dismissRequests()).toHaveLength(0);
    await r.finish();
  });

  for (const view of ['modal', 'inline'] as const) {
    it(`${view}: for a visitor sends dismiss-form and emits form:dismissed, without the survey event`, async () => {
      const server = installMock({ scenario: { latencyMs: 0 } });
      const r = await setup(server, { view });
      await r.show();

      await r.page('form:close');

      expect(r.dismissRequests()).toHaveLength(1);
      expect(r.dismissRequests()[0].body.formConfigurationId).toBe(DEFAULT_FORM_ID);
      expect(r.dismissRequests()[0].headers['x-user-name']).toBeUndefined();
      expect(r.dismissedEvents()).toHaveLength(0);
      expect(r.appEventPayloads.filter((e) => e.type === 'form:dismissed')).toEqual([{ type: 'form:dismissed', formId: DEFAULT_FORM_ID }]);
      expect(server.requests.filter((x) => x.status === 403)).toHaveLength(0);
      await r.finish();
    });
  }

  it('for a visitor, closing on the thank-you page is still not a dismissal', async () => {
    const server = installMock({ scenario: { latencyMs: 0 } });
    const r = await setup(server, { view: 'modal' });
    await r.show();
    await r.page('form:submit', { isPartialSubmit: false, response: {} });

    await r.page('form:close');

    expect(r.dismissRequests()).toHaveLength(0);
    expect(r.appEvents).not.toContain('form:dismissed');
    await r.finish();
  });

  it('a submitted survey does not carry over: the next survey closed early is a dismissal', async () => {
    const server = installMock({ scenario: { latencyMs: 0 } });
    const r = await setup(server, { view: 'modal', user: 'alice' });
    await r.show();
    await r.page('form:submit', { isPartialSubmit: false, response: {} });
    await r.page('form:close');
    expect(r.dismissRequests()).toHaveLength(0);

    await r.show(SECOND_FORM_ID);
    await r.page('form:close', {}, SECOND_FORM_ID);

    expect(r.dismissRequests().map((x) => x.body.formConfigurationId)).toEqual([SECOND_FORM_ID]);
    expect(r.dismissedEvents().map((x) => x.body.feedbackConfigurationId)).toEqual([SECOND_FORM_ID]);
    await r.finish();
  });

  it('frees the survey guard, so a later automatic survey still shows', async () => {
    const server = installMock({
      scenario: { latencyMs: 0, triggers: { screens: { '/next': { formId: SECOND_FORM_ID, onPageDelay: 0 } } } },
    });
    const r = await setup(server, { view: 'modal', user: 'alice' });
    await r.show();
    await r.page('form:close');

    await r.act(async () => {
      r.Encatch.trackScreen('/next').catch(() => {});
    });
    await r.settle(300);

    expect(server.of('show-form').map((x) => x.body.formSlugOrId)).toEqual([DEFAULT_FORM_ID, SECOND_FORM_ID]);
    await r.finish();
  });
});

describe('form ids on survey events when the page sends none', () => {
  for (const view of ['modal', 'inline'] as const) {
    it(`${view}: app events and survey events use the form that was opened`, async () => {
      const server = installMock({ scenario: { latencyMs: 0 } });
      const r = await setup(server, { view, user: 'alice' });
      await r.show();

      for (const type of ['form:show', 'form:started', 'form:section:change', 'form:answered']) {
        await r.page(type, {}, DEFAULT_FORM_ID, { emptyIds: true });
      }

      for (const type of ['form:show', 'form:started', 'form:section:change', 'form:answered']) {
        const ev = r.appEventPayloads.find((e) => e.type === type);
        expect(ev?.formId, `${type} app event`).toBe(DEFAULT_FORM_ID);
      }
      const surveyEvents = server.of('track-event').filter((x) => String(x.body.eventName).startsWith('form:'));
      expect(surveyEvents.map((x) => x.body.eventName)).toEqual(['form:show', 'form:started', 'form:answered']);
      for (const ev of surveyEvents) expect(ev.body.feedbackConfigurationId, String(ev.body.eventName)).toBe(DEFAULT_FORM_ID);
      await r.finish();
    });
  }

  it('the page\'s own form id still wins when it sends one', async () => {
    const server = installMock({ scenario: { latencyMs: 0 } });
    const r = await setup(server, { view: 'modal', user: 'alice' });
    await r.show();

    await r.page('form:started', {}, 'page-form-id');

    expect(r.appEventPayloads.find((e) => e.type === 'form:started')?.formId).toBe('page-form-id');
    await r.finish();
  });
});

describe('the survey WebView and the iOS keyboard', () => {
  // The modal lifts itself above the keyboard; WKWebView must not also add scroll
  // room for it (an empty band below the survey). react-native-webview#3948.
  it('modal: the WebView does not react to the keyboard on its own', async () => {
    const server = installMock({ scenario: { latencyMs: 0 } });
    const r = await setup(server, { view: 'modal' });
    await r.show();
    expect(r.webView().props.removeIosKeyboardObserver).toBe(true);
    await r.finish();
  });

  // The inline form does not lift itself: the app's own screen handles the keyboard,
  // so WKWebView keeps its default handling.
  it('inline: the WebView keeps its default keyboard handling', async () => {
    const server = installMock({ scenario: { latencyMs: 0 } });
    const r = await setup(server, { view: 'inline' });
    await r.show();
    expect(r.webView().props.removeIosKeyboardObserver).toBeUndefined();
    await r.finish();
  });
});

describe('the survey WebView and the Android keyboard', () => {
  // React Native can report the keyboard too short on Android; the modal asks the
  // survey page for its visual viewport to see where the keyboard really is.
  it('android modal: injects the viewport report script', async () => {
    const server = installMock({ scenario: { latencyMs: 0 } });
    const r = await setup(server, { view: 'modal', platform: 'android' });
    await r.show();
    const { ANDROID_VIEWPORT_REPORT_SCRIPT } = await import('../src/android-keyboard-overlap');
    expect(r.webView().props.injectedJavaScript).toBe(ANDROID_VIEWPORT_REPORT_SCRIPT);
    await r.finish();
  });

  it('ios modal: no viewport report script', async () => {
    const server = installMock({ scenario: { latencyMs: 0 } });
    const r = await setup(server, { view: 'modal' });
    await r.show();
    expect(r.webView().props.injectedJavaScript).toBeUndefined();
    await r.finish();
  });

  // The Android 13 case: React Native says the keyboard is 24 tall, but the page
  // sees it covering all but 71.6 of its 360. Numbers from that device's log.
  const report = (viewportHeight: number) =>
    JSON.stringify({ type: 'sdk:viewport', data: { layoutHeight: 360, viewportHeight, scale: 1 } });
  const androidModal = async (server: InstalledMock) => {
    const r = await setup(server, { view: 'modal', platform: 'android' });
    await r.show();
    const rn = r.ReactNative as any;
    // The overlay is the whole window; the web view's box sits at 506.
    rn.__setMeasureInWindow((props: Record<string, unknown>) =>
      props.collapsable === false ? [0, 506.28570556640625, 411, 360] : [0, 0, 411, 914.2857055664062]
    );
    const injected = (r.WebViewModule as any).__injected as string[];
    const sendReport = async (viewportHeight: number) => {
      await r.act(async () => {
        await r.webView().props.onMessage({ nativeEvent: { data: report(viewportHeight) } });
      });
    };
    const keyboard = async (type: 'keyboardDidShow' | 'keyboardDidHide', height = 0) => {
      await r.act(async () => rn.__emitKeyboard(type, height));
    };
    return { r, injected, sendReport, keyboard };
  };

  it('android: lifts the popup to the measured keyboard when React Native reports it too short', async () => {
    const server = installMock({ scenario: { latencyMs: 0 } });
    const { r, injected, sendReport, keyboard } = await androidModal(server);
    await keyboard('keyboardDidShow', 24);
    expect(r.lift()).toBe(24);
    // Asks the page where the keyboard ended up.
    await r.settle(450);
    expect(injected.filter((js) => js.includes('__encatchReportViewport()'))).toHaveLength(1);
    await sendReport(71.61904907226562);
    expect(r.lift()).toBeCloseTo(336.38, 1);
    // Once lifted the page is fully visible: nothing changes.
    await r.settle(350);
    await sendReport(360);
    expect(r.lift()).toBeCloseTo(336.38, 1);
    // Hiding the keyboard drops it all.
    await keyboard('keyboardDidHide');
    expect(r.lift()).toBe(0);
    await r.finish();
  });

  it('android: a report from just after the keyboard showed is not trusted; it asks again', async () => {
    const server = installMock({ scenario: { latencyMs: 0 } });
    const { r, injected, sendReport, keyboard } = await androidModal(server);
    await keyboard('keyboardDidShow', 24);
    await sendReport(71.61904907226562);
    expect(r.lift()).toBe(24);
    await r.settle(400);
    expect(injected.some((js) => js.includes('__encatchReportViewport()'))).toBe(true);
    await r.finish();
  });

  it('android: the same report twice does not lift twice', async () => {
    const server = installMock({ scenario: { latencyMs: 0 } });
    const { r, sendReport, keyboard } = await androidModal(server);
    await keyboard('keyboardDidShow', 24);
    await r.settle(350);
    await sendReport(71.61904907226562);
    const first = r.lift();
    await r.settle(350);
    // The page hasn't caught up with the move: same numbers.
    await sendReport(71.61904907226562);
    expect(r.lift()).toBe(first);
    await r.finish();
  });

  // React Native subtracts the navigation bar from the keyboard's inset, so a
  // keyboard measured early enough comes out at 0 rather than 24.
  it('android: a keyboard reported as 0 tall is measured too', async () => {
    const server = installMock({ scenario: { latencyMs: 0 } });
    const { r, injected, sendReport, keyboard } = await androidModal(server);
    await keyboard('keyboardDidShow', 0);
    await r.settle(450);
    expect(injected.filter((js) => js.includes('__encatchReportViewport()'))).toHaveLength(1);
    await sendReport(71.61904907226562);
    expect(r.lift()).toBeCloseTo(336.38, 1);
    await r.finish();
  });

  // measureInWindow answers a frame or more later on a device. If the keyboard
  // closes and opens again (now reported right) in between, the old numbers
  // must not lift the popup.
  it('android: a measurement still in flight when the keyboard shows again is dropped', async () => {
    const server = installMock({ scenario: { latencyMs: 0 } });
    const { r, sendReport, keyboard } = await androidModal(server);
    const rn = r.ReactNative as any;
    await keyboard('keyboardDidShow', 24);
    await r.settle(350);
    rn.__deferMeasureInWindow(true);
    try {
      await sendReport(71.61904907226562);
      await keyboard('keyboardDidHide');
      await keyboard('keyboardDidShow', 312.3809509277344);
      await r.act(async () => rn.__flushMeasureInWindow());
    } finally {
      rn.__deferMeasureInWindow(false);
    }
    await r.settle(50);
    expect(r.lift()).toBeCloseTo(312.38, 1);
    await r.finish();
  });

  it('android: the same with a rotation in between', async () => {
    const server = installMock({ scenario: { latencyMs: 0 } });
    const { r, sendReport, keyboard } = await androidModal(server);
    const rn = r.ReactNative as any;
    await keyboard('keyboardDidShow', 24);
    await r.settle(350);
    rn.__deferMeasureInWindow(true);
    try {
      await sendReport(71.61904907226562);
      await r.act(async () => rn.__emitDimensions({ width: 914, height: 411 }));
      await r.act(async () => rn.__flushMeasureInWindow());
    } finally {
      rn.__deferMeasureInWindow(false);
    }
    await r.settle(50);
    expect(r.lift()).toBe(24);
    await r.finish();
  });

  it('android: closing the keyboard cancels the pending requests to the page', async () => {
    const server = installMock({ scenario: { latencyMs: 0 } });
    const { r, injected, keyboard } = await androidModal(server);
    await keyboard('keyboardDidShow', 24);
    await keyboard('keyboardDidHide');
    await r.settle(1000);
    expect(injected.filter((js) => js.includes('__encatchReportViewport()'))).toHaveLength(0);
    await r.finish();
  });

  it('ios: a message shaped like a viewport report is left to the survey', async () => {
    const server = installMock({ scenario: { latencyMs: 0 } });
    const r = await setup(server, { view: 'modal', user: 'alice' });
    await r.show();
    await r.act(async () => {
      await r.webView().props.onMessage({
        nativeEvent: {
          data: JSON.stringify({ type: 'sdk:viewport', data: { layoutHeight: 360, viewportHeight: 72, scale: 1 } }),
        },
      });
    });
    await r.settle();
    expect(r.lift()).toBe(0);
    await r.page('form:close');
    expect(r.webView()).toBeUndefined();
    await r.finish();
  });

  // A plausible height from React Native is trusted over the page: the page's
  // visual viewport can lag behind when the popup moves without changing size.
  // Seen on Android 15 (Expo example): React Native said 312, the popup moved
  // up to 60, and the page still reported 361 of 480 visible, which would have
  // put the keyboard at 492 and the popup up against the status bar.
  it('android: a plausible keyboard height is trusted; the page is not asked', async () => {
    const server = installMock({ scenario: { latencyMs: 0 } });
    const { r, injected, keyboard } = await androidModal(server);
    (r.ReactNative as any).__setMeasureInWindow((props: Record<string, unknown>) =>
      props.collapsable === false ? [0, 60.571441650390625, 411, 480.7618713378906] : [0, 0, 411, 914.2857055664062]
    );
    await keyboard('keyboardDidShow', 312.3809509277344);
    await r.settle(1000);
    expect(injected.filter((js) => js.includes('__encatchReportViewport()'))).toHaveLength(0);
    // Even a report the page sends by itself is ignored.
    await r.act(async () => {
      await r.webView().props.onMessage({
        nativeEvent: {
          data: JSON.stringify({ type: 'sdk:viewport', data: { layoutHeight: 480, viewportHeight: 361.1428527832031, scale: 1 } }),
        },
      });
    });
    await r.settle(50);
    expect(r.lift()).toBeCloseTo(312.38, 1);
    await r.finish();
  });

  // A viewport report is the SDK's own message: it is not survey traffic, raises
  // no app event and sends no request, and the survey keeps working after it.
  it('a viewport report is not treated as a survey message', async () => {
    const server = installMock({ scenario: { latencyMs: 0 } });
    const r = await setup(server, { view: 'modal', user: 'alice', platform: 'android' });
    await r.show();
    const before = { events: r.appEvents.length, requests: server.requests.length };
    await r.act(async () => {
      await r.webView().props.onMessage({
        nativeEvent: {
          data: JSON.stringify({ type: 'sdk:viewport', data: { layoutHeight: 360, viewportHeight: 72, scale: 1 } }),
        },
      });
    });
    await r.settle();
    expect(r.appEvents.length).toBe(before.events);
    expect(server.requests.length).toBe(before.requests);
    await r.page('form:close');
    expect(r.webView()).toBeUndefined();
    await r.finish();
  });
});
