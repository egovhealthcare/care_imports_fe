import type { ExportTabId } from "@/components/pages/exports/ExportsLayout";
import type { ImportTabId } from "@/components/pages/ImportsLayout";

// Imports and exports share the /admin/data prefix so one care_fe sidebar
// entry stays highlighted on both.
export const importPath = (id: ImportTabId) => `/admin/data/import/${id}`;
export const exportPath = (id: ExportTabId) => `/admin/data/export/${id}`;
