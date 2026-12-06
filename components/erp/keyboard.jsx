'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef } from 'react';

const KeyboardContext = createContext(null);
const isTypingTarget = (target) => target instanceof HTMLElement && (
  target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
);

// A USB barcode scanner types like a keyboard, only far faster than a person,
// and ends with Enter. Keys closer together than this belong to one scan.
const SCAN_GAP_MS = 50;
const SCAN_MIN_LENGTH = 4;

export function KeyboardProvider({ children }) {
  const shortcuts = useRef(new Map());
  const scanHandlers = useRef([]);
  const burst = useRef({ code: '', at: -Infinity });
  const register = useCallback((combo, handler, options = {}) => {
    const key = combo.toLowerCase();
    if (shortcuts.current.has(key) && process.env.NODE_ENV !== 'production') console.warn(`ERP shortcut conflict: ${combo}`);
    shortcuts.current.set(key, { handler, allowInField: !!options.allowInField });
    return () => shortcuts.current.delete(key);
  }, []);
  const registerScan = useCallback((entry) => {
    scanHandlers.current = [...scanHandlers.current, entry];
    return () => { scanHandlers.current = scanHandlers.current.filter((item) => item !== entry); };
  }, []);
  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.defaultPrevented) return;
      if (typeof event.key !== 'string' || !event.key) return;
      // Keys inside a scan are barcode characters, never shortcuts (a "-" in a code must not change a quantity).
      if (event.key.length === 1 && burst.current.code.length > 1) return;
      const parts = [];
      if (event.ctrlKey || event.metaKey) parts.push('mod');
      if (event.altKey) parts.push('alt');
      if (event.shiftKey) parts.push('shift');
      parts.push(event.key.toLowerCase());
      const shortcut = shortcuts.current.get(parts.join('+'));
      if (!shortcut || (isTypingTarget(event.target) && !shortcut.allowInField)) return;
      event.preventDefault();
      shortcut.handler(event);
    };
    // Capture phase, so a scan's Enter never also presses whatever button has focus.
    const onScanKey = (event) => {
      if (typeof event.key !== 'string') return;
      const fast = event.timeStamp - burst.current.at < SCAN_GAP_MS;
      if (event.key === 'Enter') {
        const code = fast ? burst.current.code : '';
        burst.current = { code: '', at: -Infinity };
        // A focused text field keeps the scan: its own Enter handling runs as before.
        if (code.length < SCAN_MIN_LENGTH || isTypingTarget(event.target)) return;
        // Newest page handler first, the fallback last.
        const handlers = [...scanHandlers.current.filter((item) => item.fallback), ...scanHandlers.current.filter((item) => !item.fallback)].reverse();
        if (!handlers.length) return;
        event.preventDefault();
        event.stopPropagation();
        handlers.find((item) => item.handler.current(code) !== false);
        return;
      }
      if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return;
      burst.current = { code: (fast ? burst.current.code : '') + event.key, at: event.timeStamp };
    };
    window.addEventListener('keydown', onScanKey, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onScanKey, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);
  const value = useMemo(() => ({ register, registerScan }), [register, registerScan]);
  return <KeyboardContext.Provider value={value}>{children}</KeyboardContext.Provider>;
}

export function useShortcut(combo, handler, options) {
  const context = useContext(KeyboardContext);
  useEffect(() => context?.register(combo, handler, options), [combo, context, handler, options]);
}

/**
 * Barcode scans made while no text field has focus. The most recently mounted
 * handler gets them; returning false passes the scan on. A `fallback` handler
 * goes last.
 */
export function useScan(handler, { fallback = false } = {}) {
  const context = useContext(KeyboardContext);
  const handlerRef = useRef(handler);
  useEffect(() => { handlerRef.current = handler; });
  // Registered once per mount, so re-renders never reorder who gets the scan.
  useEffect(() => context?.registerScan({ handler: handlerRef, fallback }), [context, fallback]);
}
