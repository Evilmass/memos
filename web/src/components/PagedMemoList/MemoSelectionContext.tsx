import { createContext, useContext } from "react";

export interface MemoSelectionContextValue {
  isSelectionMode: boolean;
  selectedNames: ReadonlySet<string>;
  isSelected: (name: string) => boolean;
  toggleSelect: (name: string, options?: { shiftKey?: boolean }) => void;
}

const EMPTY_SET: ReadonlySet<string> = new Set();

const DEFAULT_SELECTION_CONTEXT: MemoSelectionContextValue = {
  isSelectionMode: false,
  selectedNames: EMPTY_SET,
  isSelected: () => false,
  toggleSelect: () => undefined,
};

export const MemoSelectionContext = createContext<MemoSelectionContextValue>(DEFAULT_SELECTION_CONTEXT);

export const useMemoSelection = (): MemoSelectionContextValue => useContext(MemoSelectionContext);
