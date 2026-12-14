import {
  Activity,
  BookOpen,
  HeartPulse,
  ListChecks,
  type LucideIcon,
  MapPin,
  Network,
  Package,
  Receipt,
  TestTubeDiagonal,
  UserPlus,
  Users,
} from "lucide-react";

import type { ExportTabId } from "@/components/pages/exports/ExportsLayout";
import type { ImportTabId } from "@/components/pages/ImportsLayout";

// Imports and exports share the /admin/data prefix so one care_fe sidebar
// entry stays highlighted on both.
export const importPath = (id: ImportTabId) => `/admin/data/import/${id}`;
export const exportPath = (id: ExportTabId) => `/admin/data/export/${id}`;

// Same icons care_fe uses for these resources in its sidebar and facility
// settings nav (Link users has no care_fe equivalent).
export const RESOURCE_ICONS: Record<ImportTabId, LucideIcon> = {
  users: Users,
  valuesets: ListChecks,
  "product-knowledge": BookOpen,
  departments: Network,
  locations: MapPin,
  "link-users": UserPlus,
  "charge-item-definition": Receipt,
  "specimen-definitions": TestTubeDiagonal,
  "observation-definition": HeartPulse,
  "activity-definition": Activity,
  product: Package,
};
