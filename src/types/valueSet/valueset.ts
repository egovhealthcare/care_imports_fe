import { Designation } from "@/types/base/code/code";
import {
  ArchiveIcon,
  FileCheckIcon,
  HelpCircle,
  NotepadTextDashedIcon,
} from "lucide-react";

export enum ValueSetStatus {
  ACTIVE = "active",
  DRAFT = "draft",
  RETIRED = "retired",
  UNKNOWN = "unknown",
}

export const VALUESET_STATUS_COLORS = {
  [ValueSetStatus.ACTIVE]: "primary",
  [ValueSetStatus.DRAFT]: "yellow",
  [ValueSetStatus.RETIRED]: "destructive",
  [ValueSetStatus.UNKNOWN]: "secondary",
} as const;

export const VALUESET_STATUS_ICONS = {
  [ValueSetStatus.ACTIVE]: FileCheckIcon,
  [ValueSetStatus.DRAFT]: NotepadTextDashedIcon,
  [ValueSetStatus.RETIRED]: ArchiveIcon,
  [ValueSetStatus.UNKNOWN]: HelpCircle,
} as const;

export interface ValueSetFilter {
  op: string;
  value: string;
  property: string;
}

export interface ValueSetConcept {
  code: string;
  display: string;
}

export interface ValueSetInclude {
  filter?: ValueSetFilter[];
  system: string;
  concept?: ValueSetConcept[];
  version?: string;
}

interface ValueSetCompose {
  exclude: ValueSetInclude[];
  include: ValueSetInclude[];
}

export interface ValueSetBase {
  slug: string;
  name: string;
  description: string;
  compose: ValueSetCompose;
  status: ValueSetStatus;
  disable_composition: boolean;
}

export interface ValueSetRead extends ValueSetBase {
  id: string;
  is_system_defined: boolean;
  auth_context: "instance" | "facility" | "facility_organization" | "user";
  created_by: string | null;
  updated_by: string | null;
}

// Importer only creates instance-level, non-inherited sets.
export interface ValueSetCreate extends ValueSetBase {
  auth_context: "instance";
  inherited: false;
}

export interface ValueSetUpdate extends ValueSetBase {
  id: string;
}

export interface ExpandRequest {
  search: string;
  count: number;
}

export interface ValueSetCodeMetadata {
  code: string;
  display: string;
  name: string;
  system: string;
  version: string;
  inactive: boolean;
}

export interface DesignationItem {
  details: Designation;
  context: Record<string, unknown>;
}

export interface ValueSetLookupResponse {
  designations: DesignationItem[];
  metadata: ValueSetCodeMetadata;
  properties: Record<string, unknown>;
}

export interface ValueSetLookupRequest {
  system: string;
  code: string;
}

export const TERMINOLOGY_SYSTEMS = {
  LOINC: "http://loinc.org",
  SNOMED: "http://snomed.info/sct",
  UCUM: "http://unitsofmeasure.org",
} as const;

export type TerminologySystem = keyof typeof TERMINOLOGY_SYSTEMS;
