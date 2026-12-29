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

// Imports and exports share one prefix so one care_fe sidebar entry stays
// highlighted on both: /admin/data for the instance, /facility/:id/settings/data
// for a facility's Settings menu.
const dataBase = (facilityId?: string) =>
  facilityId ? `/facility/${facilityId}/settings/data` : "/admin/data";
export const importPath = (id: ImportTabId, facilityId?: string) =>
  `${dataBase(facilityId)}/import/${id}`;
export const exportPath = (id: ExportTabId, facilityId?: string) =>
  `${dataBase(facilityId)}/export/${id}`;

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
