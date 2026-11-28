export type FormatAction =
  | "bold"
  | "italic"
  | "bullet"
  | "ordered"
  | "quote"
  | "paragraph"
  | "h2"
  | "h3"
  | "table"
  | "formula"
  | "row"
  | "column"
  | "undo"
  | "redo";
export interface FormatState {
  active: FormatAction[];
  plainCell: boolean;
  inTable: boolean;
  undo: boolean;
  redo: boolean;
}

export interface FormulaRequest {
  value: string;
  display: boolean;
  editing: boolean;
  allowBlock: boolean;
  apply: (value: string, display: boolean) => void;
  focus: () => void;
}
