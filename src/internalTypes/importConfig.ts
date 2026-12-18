/**
 * Column configuration for the review table.
 */
export interface ReviewColumn<TRow> {
  /** Column header text */
  header: string;

  /** Width class (e.g., "w-24", "w-48") */
  width?: string;

  /** Accessor function or field key */
  accessor: keyof TRow | ((row: TRow) => string | number | undefined);
}

/**
 * Represents a parsed and validated row ready for review.
 */
export interface ProcessedRow<TRow> {
  /** Original row index in CSV (1-indexed, accounting for header) */
  rowIndex: number;

  /** Raw cell values from CSV */
  raw: string[];

  /** Validation errors (empty if row is valid) */
  errors: string[];

  /** Parsed data (always present for display, check errors for validity) */
  data: TRow;
}
