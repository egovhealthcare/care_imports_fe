import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Upload,
} from "lucide-react";
import { Fragment, useCallback, useMemo, useRef, useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { Progress } from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { ValueSetRead } from "@/types/valueSet/valueset";
import valueSetApi from "@/types/valueSet/valueSetApi";
import { downloadCsv } from "@/Utils/csv";
import { batchFetchAll } from "@/Utils/importHelpers";
import { mutate } from "@/Utils/request/mutate";
import type {
  GroupedValueSet,
  ProcessedValueSetRow,
  ValueSetImportResults,
} from "@/Utils/valuesetHelpers";
import {
  applyVerificationResults,
  buildValueSetPayload,
  generateSampleValueSetCsv,
  groupRowsBySlug,
  parseValueSetCsv,
  verifyAllCodes,
} from "@/Utils/valuesetHelpers";

type ActiveView =
  | { kind: "upload" }
  | { kind: "verifying"; fileName: string }
  | { kind: "review"; rows: ProcessedValueSetRow[]; fileName: string }
  | {
      kind: "importing";
      rows: ProcessedValueSetRow[];
      fileName: string;
      results: ValueSetImportResults;
    }
  | { kind: "done"; results: ValueSetImportResults };

/**
 * Combined ValueSet import page.
 *
 * Flow: upload → verifying (code lookup) → review (group-based) → importing → done
 *
 * ValueSet imports are group-based (rows grouped by slug): all valid groups
 * are auto-imported. ImportFlow is not used here because ValueSets
 * operate on groups of rows rather than individual rows.
 */
export default function ValueSetImportNew() {
  const [activeView, setActiveView] = useState<ActiveView>({ kind: "upload" });
  const [uploadError, setUploadError] = useState("");
  const [verifyProgress, setVerifyProgress] = useState({ done: 0, total: 0 });
  const cancelRef = useRef(false);

  // ─── Verification (direct async, not useEffect) ───────────────────
  const startVerification = useCallback(
    async (rows: ProcessedValueSetRow[], fileName: string) => {
      cancelRef.current = false;
      setVerifyProgress({ done: 0, total: 0 });
      setActiveView({ kind: "verifying", fileName });

      const verificationMap = await verifyAllCodes(rows, (done, total) => {
        if (cancelRef.current) return;
        setVerifyProgress({ done, total });
      });

      if (cancelRef.current) return;

      const updatedRows = applyVerificationResults(rows, verificationMap);
      setActiveView({ kind: "review", rows: updatedRows, fileName });
    },
    [],
  );

  // ─── Handlers ─────────────────────────────────────────────────────
  const handleBack = useCallback(() => {
    cancelRef.current = true;
    setActiveView({ kind: "upload" });
    setUploadError("");
    setVerifyProgress({ done: 0, total: 0 });
  }, []);

  const handleFileUpload = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      if (!file) return;

      if (file.type !== "text/csv" && !file.name.endsWith(".csv")) {
        setUploadError("Please upload a valid CSV file");
        return;
      }

      const reader = new FileReader();
      reader.onload = (e) => {
        const csvText = e.target?.result as string;
        const { rows, error } = parseValueSetCsv(csvText);

        if (error) {
          setUploadError(error);
          return;
        }
        if (rows.length === 0) {
          setUploadError("CSV has no data rows");
          return;
        }

        setUploadError("");
        startVerification(rows, file.name);
      };
      reader.onerror = () => setUploadError("Error reading CSV file");
      reader.readAsText(file);
    },
    [startVerification],
  );

  // ─── Upload Screen ─────────────────────────────────────────────────
  if (activeView.kind === "upload") {
    return (
      <div className="max-w-3xl mx-auto">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Upload className="h-5 w-5" />
              Import Value Sets from CSV
            </CardTitle>
            <CardDescription>
              Upload a CSV file to create or update value sets. Concept codes
              will be verified before import.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="border-2 border-dashed border-border rounded-lg p-8 text-center">
              <input
                type="file"
                accept=".csv"
                onChange={handleFileUpload}
                className="hidden"
                id="valueset-csv-upload"
              />
              <label htmlFor="valueset-csv-upload" className="cursor-pointer">
                <div className="flex flex-col items-center gap-4">
                  <Upload className="h-12 w-12 text-muted-foreground" />
                  <div>
                    <p className="text-lg font-medium">
                      Click to upload CSV file
                    </p>
                    <p className="text-sm text-muted-foreground">
                      Required: name, slug, compose_type, system, entry_type
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={(e) => {
                      e.preventDefault();
                      downloadCsv(
                        "sample_valueset_import.csv",
                        generateSampleValueSetCsv(),
                      );
                    }}
                  >
                    Download Sample CSV
                  </Button>
                </div>
              </label>
            </div>

            {uploadError && (
              <Alert className="mt-4" variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>{uploadError}</AlertDescription>
              </Alert>
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  // ─── Verifying Codes ───────────────────────────────────────────────
  if (activeView.kind === "verifying") {
    const pct =
      verifyProgress.total > 0
        ? Math.round((verifyProgress.done / verifyProgress.total) * 100)
        : 0;

    return (
      <div className="max-w-4xl mx-auto">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Loader2 className="h-5 w-5 animate-spin" />
              Verifying Codes
            </CardTitle>
            <CardDescription>
              {verifyProgress.total > 0
                ? `Checking ${verifyProgress.done} / ${verifyProgress.total} unique codes against the server…`
                : "Collecting codes to verify…"}
            </CardDescription>
            {verifyProgress.total > 0 && (
              <div className="mt-4">
                <Progress value={pct} className="h-2" />
              </div>
            )}
          </CardHeader>
        </Card>
      </div>
    );
  }

  // ─── Importing Progress ────────────────────────────────────────────
  if (activeView.kind === "importing") {
    const { results } = activeView;
    const groups = groupRowsBySlug(activeView.rows);
    const validCount = groups.filter(
      (g) =>
        g.errors.length === 0 && g.rows.every((r) => r.errors.length === 0),
    ).length;
    const pct =
      validCount > 0 ? Math.round((results.processed / validCount) * 100) : 0;

    return (
      <div className="max-w-4xl mx-auto">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Loader2 className="h-5 w-5 animate-spin" />
              Importing Value Sets
            </CardTitle>
            <CardDescription>
              {results.processed} / {validCount} processed
            </CardDescription>
            <div className="mt-4">
              <Progress value={pct} className="h-2" />
            </div>
          </CardHeader>
        </Card>
      </div>
    );
  }

  // ─── Done ──────────────────────────────────────────────────────────
  if (activeView.kind === "done") {
    const { results } = activeView;
    return (
      <div className="max-w-4xl mx-auto">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-green-600" />
              Value Set Import Complete
            </CardTitle>
            <CardDescription>
              Created: {results.created} · Updated: {results.updated} · Failed:{" "}
              {results.failed}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {results.failures.length > 0 && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>
                  {results.failures.slice(0, 10).map((f) => (
                    <div key={f.slug}>
                      <strong>{f.name || f.slug}:</strong> {f.reason}
                    </div>
                  ))}
                </AlertDescription>
              </Alert>
            )}
            <Button variant="outline" onClick={handleBack}>
              Import Another File
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  // ─── Review Screen ─────────────────────────────────────────────────
  return (
    <ValueSetReviewScreen
      rows={activeView.rows}
      fileName={activeView.fileName}
      onBack={handleBack}
      onViewChange={setActiveView}
    />
  );
}

// ─── Review Screen Component ─────────────────────────────────────────

interface ValueSetReviewScreenProps {
  rows: ProcessedValueSetRow[];
  fileName: string;
  onBack: () => void;
  onViewChange: (view: ActiveView) => void;
}

function ValueSetReviewScreen({
  rows,
  fileName,
  onBack,
  onViewChange,
}: ValueSetReviewScreenProps) {
  const groups = useMemo(() => groupRowsBySlug(rows), [rows]);
  const [expandedSlugs, setExpandedSlugs] = useState<Set<string>>(new Set());

  const toggleExpand = useCallback((slug: string) => {
    setExpandedSlugs((prev) => {
      const next = new Set(prev);
      if (next.has(slug)) {
        next.delete(slug);
      } else {
        next.add(slug);
      }
      return next;
    });
  }, []);

  const validGroupSlugs = useMemo(
    () =>
      groups
        .filter(
          (g) =>
            g.errors.length === 0 && g.rows.every((r) => r.errors.length === 0),
        )
        .map((g) => g.slug),
    [groups],
  );

  const [selectedSlugs, setSelectedSlugs] = useState<Set<string>>(
    () => new Set(validGroupSlugs),
  );

  const validCount = validGroupSlugs.length;
  const invalidCount = groups.length - validCount;

  const selectedValidCount = useMemo(
    () => validGroupSlugs.filter((slug) => selectedSlugs.has(slug)).length,
    [selectedSlugs, validGroupSlugs],
  );

  const allValidSelected = validCount > 0 && selectedValidCount === validCount;

  const handleToggleGroup = useCallback((slug: string, isValid: boolean) => {
    if (!isValid) return;
    setSelectedSlugs((prev) => {
      const next = new Set(prev);
      if (next.has(slug)) {
        next.delete(slug);
      } else {
        next.add(slug);
      }
      return next;
    });
  }, []);

  const handleToggleAll = useCallback(
    (checked: boolean) => {
      setSelectedSlugs(checked ? new Set(validGroupSlugs) : new Set());
    },
    [validGroupSlugs],
  );

  const handleImport = useCallback(async () => {
    const selectedGroups = groups.filter(
      (g) =>
        selectedSlugs.has(g.slug) &&
        g.errors.length === 0 &&
        g.rows.every((r) => r.errors.length === 0),
    );

    if (selectedGroups.length === 0) return;

    const results: ValueSetImportResults = {
      processed: 0,
      created: 0,
      updated: 0,
      failed: 0,
      failures: [],
    };

    onViewChange({ kind: "importing", rows, fileName, results });

    // Detail routes are keyed by id now; the list has no slug filter, so map slugs once.
    const existingIds = batchFetchAll<ValueSetRead>(valueSetApi.list, {
      queryParams: { auth_context: "instance" },
    }).then((sets) => new Map(sets.map((v) => [v.slug, v.id])));
    existingIds.catch(() => {}); // surfaced per group in importGroup

    for (const group of selectedGroups) {
      await importGroup(group, results, existingIds);
      onViewChange({
        kind: "importing",
        rows,
        fileName,
        results: { ...results },
      });
    }

    onViewChange({ kind: "done", results });
  }, [groups, selectedSlugs, rows, fileName, onViewChange]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Review Value Sets</CardTitle>
        <CardDescription>
          File: {fileName} · Select value sets to import. Groups with errors
          cannot be selected.
        </CardDescription>
        <div className="flex gap-2 mt-2">
          <Badge variant="success">{validCount} valid</Badge>
          {invalidCount > 0 && (
            <Badge variant="danger">{invalidCount} invalid</Badge>
          )}
          <Badge variant="secondary">{groups.length} total</Badge>
        </div>
      </CardHeader>
      <CardContent>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
          <div>
            Selected {selectedValidCount} of {validCount} valid value sets
          </div>
          <div className="flex items-center gap-2">
            <Checkbox
              id="valueset-select-all"
              checked={allValidSelected}
              onCheckedChange={(checked) => handleToggleAll(checked === true)}
              disabled={validCount === 0}
            />
            <label htmlFor="valueset-select-all" className="cursor-pointer">
              Select all valid value sets
            </label>
          </div>
        </div>

        <div className="max-h-96 overflow-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-12">Select</TableHead>
                <TableHead className="w-8" />
                <TableHead className="w-48">Name</TableHead>
                <TableHead>Slug</TableHead>
                <TableHead>Concepts</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {groups.map((group) => {
                const isValid =
                  group.errors.length === 0 &&
                  group.rows.every((r) => r.errors.length === 0);
                const isSelected = selectedSlugs.has(group.slug);
                const isExpanded = expandedSlugs.has(group.slug);
                const ExpandIcon = isExpanded ? ChevronDown : ChevronRight;

                return (
                  <Fragment key={group.slug}>
                    <TableRow
                      className={
                        !isValid
                          ? "bg-destructive/5"
                          : isSelected
                            ? "bg-primary/5"
                            : undefined
                      }
                    >
                      <TableCell>
                        <Checkbox
                          aria-label={`Select ${group.name || group.slug}`}
                          checked={isSelected}
                          onCheckedChange={() =>
                            handleToggleGroup(group.slug, isValid)
                          }
                          disabled={!isValid}
                        />
                      </TableCell>
                      <TableCell className="pl-0">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={isExpanded ? "Collapse" : "Expand"}
                          onClick={() => toggleExpand(group.slug)}
                        >
                          <ExpandIcon />
                        </Button>
                      </TableCell>
                      <TableCell>{group.name || "—"}</TableCell>
                      <TableCell className="font-mono text-xs">
                        {group.slug}
                      </TableCell>
                      <TableCell>{group.rows.length}</TableCell>
                      <TableCell className="whitespace-normal">
                        {isValid ? (
                          <span className="text-green-700">Valid</span>
                        ) : (
                          <span className="text-destructive">
                            {group.errors.length > 0
                              ? group.errors.join(", ")
                              : `${group.rows.filter((r) => r.errors.length > 0).length} row(s) with errors`}
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                    {isExpanded &&
                      group.rows.map((row) => (
                        <TableRow
                          key={`${group.slug}-${row.rowIndex}`}
                          className={
                            row.errors.length > 0
                              ? "bg-destructive/5"
                              : undefined
                          }
                        >
                          <TableCell />
                          <TableCell />
                          <TableCell className="text-xs text-muted-foreground">
                            {row.data.system}
                          </TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">
                            {row.data.code || "—"}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {row.resolvedDisplay || row.data.display || "—"}
                          </TableCell>
                          <TableCell className="whitespace-normal text-xs">
                            {row.errors.length > 0 ? (
                              <span className="text-destructive">
                                {row.errors.join(", ")}
                              </span>
                            ) : (
                              <span className="text-green-700">Valid</span>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                  </Fragment>
                );
              })}
            </TableBody>
          </Table>
        </div>

        <div className="flex justify-between mt-4">
          <Button variant="outline" onClick={onBack}>
            Back
          </Button>
          <Button onClick={handleImport} disabled={selectedValidCount === 0}>
            Import {selectedValidCount} Value Set
            {selectedValidCount !== 1 ? "s" : ""}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

// ─── Import Helpers ──────────────────────────────────────────────────

async function importGroup(
  group: GroupedValueSet,
  results: ValueSetImportResults,
  existingIds: Promise<Map<string, string>>,
): Promise<void> {
  try {
    const payload = buildValueSetPayload(group);
    const existingId = (await existingIds).get(group.slug);

    if (existingId) {
      await mutate(valueSetApi.update, {
        pathParams: { id: existingId },
      })({ ...payload, id: existingId });
      results.updated++;
    } else {
      await mutate(valueSetApi.create)(payload);
      results.created++;
    }
    results.processed++;
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Unknown error";
    results.processed++;
    results.failed++;
    results.failures.push({ slug: group.slug, name: group.name, reason });
  }
}
