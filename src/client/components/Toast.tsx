import React, { createContext, useCallback, useContext, useState } from 'react';
import { Attention, Check, Refresh } from '@icon-park/react';

type ToastKind = 'default' | 'success' | 'error' | 'sync';

interface ToastItem {
  id: string;
  message: string;
  kind: ToastKind;
}

interface ToastContextValue {
  toast: (message: string, kind?: ToastKind) => void;
}

const ToastContext = createContext<ToastContextValue>({ toast: () => {} });

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const toast = useCallback((message: string, kind: ToastKind = 'default') => {
    const id = Math.random().toString(36).slice(2, 10);
    setItems((prev) => [...prev.slice(-2), { id, message, kind }]);
    setTimeout(() => {
      setItems((prev) => prev.filter((item) => item.id !== id));
    }, 2800);
  }, []);

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <div
        className="pointer-events-none fixed inset-x-0 top-0 z-[100] flex flex-col items-center gap-2 px-4 pt-3 safe-top"
        aria-live="polite"
      >
        {items.map((item) => (
          <div
            key={item.id}
            className="modal-pop pointer-events-auto flex max-w-[340px] items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-[13px] font-medium text-[var(--ink)] shadow-[0_8px_30px_rgba(0,0,0,0.12)]"
          >
            {item.kind === 'success' && (
              <Check theme="outline" size="14" fill="#52BC6C" strokeWidth={4} />
            )}
            {item.kind === 'error' && (
              <Attention theme="filled" size="15" fill="#EE5A4A" />
            )}
            {item.kind === 'sync' && (
              <Refresh theme="outline" size="14" fill="var(--accent)" strokeWidth={3.6} />
            )}
            <span className="truncate">{item.message}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
