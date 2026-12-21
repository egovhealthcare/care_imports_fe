import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { downloadCsv } from "@/Utils/csv";
import { csvEscape } from "@/Utils/importHelpers";
import { AlertCircle, Download, Upload } from "lucide-react";
import { useId, useRef } from "react";

export interface CsvUploaderProps {
  /** Title displayed in the card header */
  title: string;

  /** Description displayed below the title */
  description?: string;

  /** Called with the selected CSV files */
  onFilesSelect: (files: File[]) => void;

  /** Allow selecting several files at once */
  multiple?: boolean;

  /** Error message to display (e.g., missing headers) */
  error?: string;

  /** Sample CSVs for download */
  samples?: { filename: string; headers: string[]; rows: string[][] }[];

  /** Optional hints shown below the upload area */
  hints?: string[];

  /** Whether the uploader is disabled (e.g., master data override) */
  disabled?: boolean;

  /** Message to show when disabled */
  disabledMessage?: string;
}

const isCsv = (f: File) => f.type === "text/csv" || f.name.endsWith(".csv");

export function CsvUploader({
  title,
  description,
  onFilesSelect,
  multiple = false,
  error,
  samples,
  hints,
  disabled = false,
  disabledMessage,
}: CsvUploaderProps) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const select = (list: FileList | null | undefined) => {
    const files = Array.from(list ?? [])
      .filter(isCsv)
      .slice(0, multiple ? undefined : 1);
    if (files.length > 0) onFilesSelect(files);
  };

  const downloadSamples = () => {
    for (const { filename, headers, rows } of samples ?? []) {
      downloadCsv(
        filename,
        [headers, ...rows]
          .map((row) => row.map(csvEscape).join(","))
          .join("\n"),
      );
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Upload className="h-5 w-5" />
          {title}
        </CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent>
        {disabled && disabledMessage ? (
          <Alert>
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{disabledMessage}</AlertDescription>
          </Alert>
        ) : (
          <>
            <div
              className="border-2 border-dashed border-border rounded-lg p-8 text-center hover:border-primary transition-colors cursor-pointer"
              onDrop={(event) => {
                event.preventDefault();
                if (!disabled) select(event.dataTransfer.files);
              }}
              onDragOver={(event) => event.preventDefault()}
              onClick={() => inputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  inputRef.current?.click();
                }
              }}
              role="button"
              tabIndex={0}
              aria-label="Upload CSV file"
            >
              <input
                ref={inputRef}
                type="file"
                accept=".csv"
                multiple={multiple}
                onChange={(event) => {
                  select(event.target.files);
                  event.target.value = ""; // lets the same file be picked again
                }}
                className="hidden"
                id={inputId}
                disabled={disabled}
              />
              <div className="flex flex-col items-center gap-4">
                <Upload className="h-12 w-12 text-muted-foreground" />
                <div>
                  <p className="text-lg font-medium">
                    Click to upload CSV file
                  </p>
                  <p className="text-sm text-muted-foreground">
                    or drag and drop
                  </p>
                </div>
                {hints && hints.length > 0 && (
                  <div className="text-xs text-muted-foreground space-y-1">
                    {hints.map((hint, i) => (
                      <p key={i}>{hint}</p>
                    ))}
                  </div>
                )}
                {samples && samples.length > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      downloadSamples();
                    }}
                  >
                    <Download className="h-4 w-4 mr-2" />
                    Download Sample CSV{samples.length > 1 ? "s" : ""}
                  </Button>
                )}
              </div>
            </div>

            {error && (
              <Alert className="mt-4" variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
