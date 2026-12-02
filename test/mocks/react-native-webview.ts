import React from 'react';

/** Scripts the SDK injected with `injectJavaScript`, oldest first. */
export const __injected: string[] = [];

/** Renders nothing; its ref records `injectJavaScript` calls in `__injected`. */
export const WebView = React.forwardRef(function WebView(_props: Record<string, unknown>, ref) {
  React.useImperativeHandle(ref, () => ({
    injectJavaScript: (js: string) => {
      __injected.push(js);
    },
  }));
  return null;
});
export default WebView;
