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
