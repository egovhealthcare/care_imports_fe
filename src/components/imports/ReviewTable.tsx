import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { ProcessedRow, ReviewColumn } from "@/internalTypes/importConfig";
import { useCallback, useMemo, useState } from "react";

export interface ReviewTableProps<TRow> {
  /** Processed rows to display */
  rows: ProcessedRow<TRow>[];

  /** Column definitions */
  columns: ReviewColumn<TRow>[];

  /** Resource name for display */
  resourceName: string;

  /** Called when user clicks "Start Import" with selected row indices */
  onStartImport: (selectedRowIndices: Set<number>) => void;

  /** Called when user clicks "Back" */
  onBack: () => void;

  /** Whether the import button should be disabled */
  importDisabled?: boolean;

  /** Label for the continue/import button */
  continueLabel?: string;

  /** Show row selection checkboxes (default: true) */
  selectable?: boolean;
}

export function ReviewTable<TRow>({
  rows,
  columns,
  resourceName,
  onStartImport,
  onBack,
  importDisabled = false,
  continueLabel,
  selectable,
}: ReviewTableProps<TRow>) {
  const validRowIds = useMemo(
    () =>
      rows.filter((row) => row.errors.length === 0).map((row) => row.rowIndex),
    [rows],
  );

  const [selectedRowIds, setSelectedRowIds] = useState<Set<number>>(
    () => new Set(validRowIds),
  );

  const validCount = validRowIds.length;
  const invalidCount = rows.length - validCount;

  const selectedValidCount = useMemo(
    () => validRowIds.filter((id) => selectedRowIds.has(id)).length,
    [selectedRowIds, validRowIds],
  );

  const allValidSelected = validCount > 0 && selectedValidCount === validCount;

  const importCount = selectable ? selectedValidCount : validCount;

  const handleToggleRow = useCallback((rowIndex: number, isValid: boolean) => {
    if (!isValid) return;
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowIndex)) {
        next.delete(rowIndex);
      } else {
        next.add(rowIndex);
      }
      return next;
    });
  }, []);

  const handleToggleAll = useCallback(
    (checked: boolean) => {
      setSelectedRowIds(checked ? new Set(validRowIds) : new Set());
    },
    [validRowIds],
  );

  const handleStartImport = useCallback(() => {
    onStartImport(selectable ? selectedRowIds : new Set(validRowIds));
  }, [onStartImport, selectable, selectedRowIds, validRowIds]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Review {resourceName}</CardTitle>
        <CardDescription>
          {selectable
            ? "Select items to import. Rows with errors cannot be selected."
            : "Validate data before importing. Rows with errors will be skipped."}
        </CardDescription>
        <div className="flex gap-2 mt-2">
          <Badge variant="success">{validCount} valid</Badge>
          {invalidCount > 0 && (
            <Badge variant="danger">{invalidCount} invalid</Badge>
          )}
          <Badge variant="secondary">{rows.length} total</Badge>
        </div>
      </CardHeader>
      <CardContent>
        {selectable && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
            <div>
              Selected {selectedValidCount} of {validCount} valid rows
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                id="review-table-select-all"
                checked={allValidSelected}
                onCheckedChange={(checked) => handleToggleAll(checked === true)}
                disabled={validCount === 0}
              />
              <label
                htmlFor="review-table-select-all"
                className="cursor-pointer"
              >
                Select all valid rows
              </label>
            </div>
          </div>
        )}

        <div className="max-h-[60vh] overflow-auto">
          <Table>
            <TableHeader>
              <TableRow>
                {selectable && <TableHead className="w-12">Select</TableHead>}
                <TableHead className="w-16">Row</TableHead>
                {columns.map((col, i) => (
                  <TableHead key={i} className={col.width}>
                    {col.header}
                  </TableHead>
                ))}
                {invalidCount > 0 && <TableHead>Errors</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const isValid = row.errors.length === 0;
                const isSelected = selectedRowIds.has(row.rowIndex);

                return (
                  <TableRow
                    key={row.rowIndex}
                    className={
                      !isValid
                        ? "bg-destructive/5"
                        : selectable && isSelected
                          ? "bg-primary/5"
                          : undefined
                    }
                  >
                    {selectable && (
                      <TableCell>
                        <Checkbox
                          aria-label={`Select row ${row.rowIndex}`}
                          checked={isSelected}
                          onCheckedChange={() =>
                            handleToggleRow(row.rowIndex, isValid)
                          }
                          disabled={!isValid}
                        />
                      </TableCell>
                    )}
                    <TableCell className="text-muted-foreground">
                      {row.rowIndex}
                    </TableCell>
                    {columns.map((col, i) => (
                      <TableCell key={i}>
                        {row.data
                          ? typeof col.accessor === "function"
                            ? (col.accessor(row.data) ?? "—")
                            : ((row.data[col.accessor] as string) ?? "—")
                          : "—"}
                      </TableCell>
                    ))}
                    <TableCell className="whitespace-normal">
                      {isValid ? (
                        <span className="text-green-700">Valid</span>
                      ) : (
                        <span
                          className="text-destructive"
                          title={row.errors.join("\n")}
                        >
                          {row.errors.join(", ")}
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>

        <div className="flex justify-between mt-4">
          <Button variant="outline" onClick={onBack}>
            Back
          </Button>
          <Button
            onClick={handleStartImport}
            disabled={importDisabled || importCount === 0}
          >
            {continueLabel ??
              `Import ${importCount} ${importCount === 1 ? resourceName : `${resourceName}s`}`}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
