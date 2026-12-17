"use client";

// Whether WhatsApp is on, shared between the phone form that changes it and the
// notification choices that depend on it (S59), so that saving one updates the
// other without a reload. Without the provider (the portal) nothing is shared.
import { createContext, useContext, useState, type ReactNode } from "react";

export interface WhatsAppState {
  /** "+91 98765 43210", or null when no number is stored. */
  phone: string | null;
  on: boolean;
}

interface Shared {
  state: WhatsAppState;
  set: (state: WhatsAppState) => void;
}

const Context = createContext<Shared | null>(null);

export function WhatsAppStateProvider({
  initial,
  children,
}: {
  initial: WhatsAppState;
  children: ReactNode;
}) {
  const [state, set] = useState<WhatsAppState>({
    phone: initial.phone,
    on: initial.on,
  });
  return <Context value={{ state, set }}>{children}</Context>;
}

export const useWhatsAppState = () => useContext(Context);
