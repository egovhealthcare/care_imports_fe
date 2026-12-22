import { Loader2 } from "lucide-react";
import { useState } from "react";

import { CsvUploader } from "@/components/imports/CsvUploader";
import { ImportProgress } from "@/components/imports/ImportProgress";
import { ReviewTable } from "@/components/imports/ReviewTable";
import MasterDataFileSelector from "@/components/shared/MasterDataFileSelector";
import { ResourceCategoryPicker } from "@/components/shared/ResourceCategoryPicker";
import { disableOverride } from "@/config";
import { useMasterDataAvailability } from "@/hooks/useMasterDataAvailability";
import {
  ResourceCategorySubType,
  type ResourceCategoryRead,
} from "@/types/base/resourceCategory/resourceCategory";
import { downloadCsv } from "@/Utils/export";

import {
  parseRows,
  readRecords,
  resultsCsv,
  summarize,
  upsert,
  validate,
  type Outcome,
  type Row,
} from "./pipeline";
import {
  columnsOf,
  usedColumns,
  type ImportCtx,
  type InputFile,
  type ResourceSpec,
} from "./spec";

type State =
  | { step: "upload"; error?: string }
  | { step: "validating"; count: number }
  | {
      step: "review";
      rows: Row[];
      notice?: string;
      lookups?: ImportCtx["lookups"];
    }
  | { step: "importing"; rows: Row[]; done: number }
  | { step: "done"; rows: Row[]; outcomes: Outcome[] };

export default function ImportPage<R, P>({
  spec,
  facilityId,
}: {
  spec: ResourceSpec<R, P>;
  facilityId?: string;
}) {
  const [state, setState] = useState<State>({ step: "upload" });
  const [category, setCategory] = useState<ResourceCategoryRead>();
  const [options, setOptions] = useState<Record<string, string>>({});
  const { availability, files } = useMasterDataAvailability();
  const hasDataset = !!spec.dataset && !!availability[spec.dataset];
  const ctx = { facilityId, category, options };
  const Setup = spec.setup;
  const columns = columnsOf(spec);

  const load = async (files: InputFile[]) => {
    const read = readRecords(files, spec);
    if ("error" in read) {
      setState({ step: "upload", error: read.error });
      return;
    }
    setState({ step: "validating", count: read.rows.length });
    try {
      const checked = await validate(
        parseRows(read.rows, spec, ctx),
        spec,
        ctx,
      );
      setState({ step: "review", ...checked, notice: read.notice });
    } catch (error) {
      setState({
        step: "upload",
        error: error instanceof Error ? error.message : "Validation failed",
      });
    }
  };

  const startImport = async (selected: Set<number>) => {
    if (state.step !== "review") return;
    const rows = state.rows.filter(
      (r) => r.errors.length === 0 && selected.has(r.rowIndex),
    );
    if (rows.length === 0) return;
    const lookups = state.lookups;
    setState({ step: "importing", rows, done: 0 });
    const outcomes = await upsert(spec, rows, { ...ctx, lookups }, (done) =>
      setState((s) => (s.step === "importing" ? { ...s, done } : s)),
    ).catch((error): Outcome[] =>
      rows.map(() => ({
        status: "failed",
        reason: error instanceof Error ? error.message : "Import failed",
      })),
    );
    setState({ step: "done", rows, outcomes });
  };

  const reset = () => setState({ step: "upload" });

  switch (state.step) {
    case "upload":
      return (
        <div className="flex flex-col gap-6">
          {spec.instanceLevel && !facilityId && (
            <span className="bg-yellow-50 border border-yellow-200 p-2 rounded">
              Facility not selected, imports will be created at instance level.
            </span>
          )}
          {spec.categoryPicker && facilityId && (
            <div className="flex flex-col gap-2">
              <ResourceCategoryPicker
                facilityId={facilityId}
                resourceType={spec.categoryPicker}
                resourceSubType={ResourceCategorySubType.other}
                value={category?.slug}
                onValueChange={setCategory}
                placeholder="Select a category (optional, overrides CSV)"
              />
              <label className="text-xs text-muted-foreground">
                (Optional) Select a category for the {spec.plural.toLowerCase()}{" "}
                being imported. It will{" "}
                <span className="font-semibold">
                  override any category in the CSV
                </span>
                .
              </label>
            </div>
          )}
          {Setup && (
            <Setup
              facilityId={facilityId}
              options={options}
              onChange={setOptions}
            />
          )}
          {hasDataset &&
            (spec.combine ? (
              <MasterDataFileSelector
                title={spec.plural}
                files={files[spec.dataset!] ?? []}
                selectCount={2}
                onFilesSelected={(selected) =>
                  load(
                    selected.map((f) => ({
                      name: f.fileName,
                      text: f.csvText,
                    })),
                  )
                }
              />
            ) : (
              <MasterDataFileSelector
                title={spec.plural}
                files={files[spec.dataset!] ?? []}
                onFileSelected={(text, name) => load([{ name, text }])}
              />
            ))}
          <CsvUploader
            title={`Import ${spec.plural} from CSV`}
            description={spec.description}
            multiple={!!spec.combine}
            onFilesSelect={(selected) =>
              Promise.all(
                selected.map(async (f) => ({
                  name: f.name,
                  text: await f.text(),
                })),
              ).then(load)
            }
            error={state.error}
            samples={(
              spec.samples ?? [
                {
                  name: `sample_${spec.name.toLowerCase()}_import.csv`,
                  headers: columns,
                  rows: spec.sample,
                },
              ]
            ).map((f) => {
              const headers = usedColumns(f.headers, f.rows);
              return {
                filename: f.name,
                headers,
                rows: f.rows.map((r) => headers.map((c) => r[c] ?? "")),
              };
            })}
            hints={[
              `Required: ${spec.required.join(", ")}`,
              "Existing items with the same key are updated",
            ]}
            disabled={disableOverride && hasDataset}
            disabledMessage={`Manual uploads are disabled because this build includes a ${spec.name.toLowerCase()} dataset in the repository.`}
          />
        </div>
      );

    case "validating":
      return (
        <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          <p className="text-sm text-muted-foreground">
            Validating {state.count} row{state.count !== 1 ? "s" : ""}…
          </p>
        </div>
      );

    case "review":
      return (
        <div className="flex flex-col gap-4">
          {[state.notice, spec.reviewNote].filter(Boolean).map((note) => (
            <span
              key={note}
              className="bg-yellow-50 border border-yellow-200 p-2 rounded text-sm"
            >
              {note}
            </span>
          ))}
          <ReviewTable<Row["data"]>
            rows={state.rows}
            columns={spec.review.map(({ header, value }) => ({
              header,
              accessor: (row) => value(row, { ...ctx, lookups: state.lookups }),
            }))}
            resourceName={spec.name}
            onStartImport={startImport}
            onBack={reset}
            selectable
          />
        </div>
      );

    case "importing":
    case "done": {
      const total = state.rows.length;
      const done = state.step === "done" ? total : state.done;
      return (
        <ImportProgress
          resourceName={spec.name}
          progress={{
            total,
            processed: done,
            percentComplete: Math.round((done / total) * 100),
          }}
          results={
            state.step === "done" ? summarize(state.rows, state.outcomes) : null
          }
          isImporting={state.step === "importing"}
          onReset={reset}
          onDownloadResults={
            state.step === "done"
              ? () =>
                  downloadCsv(
                    `${spec.fileName}_import_results.csv`,
                    resultsCsv(spec, state.rows, state.outcomes),
                  )
              : undefined
          }
        />
      );
    }
  }
}
