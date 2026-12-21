import { createContext, useContext } from 'react';

export interface PageActivityControls {
  /** False for roles or views that have no scoped Activity Log. */
  visible: boolean;
  open: boolean;
  toggle: () => void;
}

export const PageActivityContext = createContext<PageActivityControls | null>(null);

export function usePageActivity() {
  return useContext(PageActivityContext);
}
