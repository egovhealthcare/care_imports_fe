import { buildHeaderMapping } from "@/internalTypes/common";
import {
  CEFR_LEVELS,
  USER_LANGUAGE_SYSTEM,
  UserCommunication,
  UserCreate,
} from "@/types/user/user";
import { z } from "zod";

// ─── Required & Optional Headers ───────────────────────────────────
export const USER_REQUIRED_HEADERS = [
  "prefix",
  "firstName",
  "lastName",
  "email",
  "phoneNumber",
  "gender",
  "password",
  "username",
] as const;

export const USER_OPTIONAL_HEADERS = [
  "geoOrganization",
  "suffix",
  "communication",
  "qualification",
] as const;

// ─── Header Mapping (normalized → canonical) ─────────────────────
export const USER_HEADER_MAP: Record<string, string> = buildHeaderMapping([
  ...USER_REQUIRED_HEADERS,
  ...USER_OPTIONAL_HEADERS,
]);

// ─── Gender Enum ───────────────────────────────────────────────────
export const GenderSchema = z.enum([
  "male",
  "female",
  "transgender",
  "non_binary",
]);

export type Gender = z.infer<typeof GenderSchema>;

// ─── Multi-value cells ─────────────────────────────────────────────
// Entries are separated by ";", so values cannot contain ";" (or ":" / "|"
// inside their own entry).
const splitEntries = (value: string) =>
  value
    .split(";")
    .map((entry) => entry.trim())
    .filter(Boolean);

/**
 * Communication cell: `code[:preferred][:LEVEL]` per language, e.g.
 * `eng:preferred:C1;hin:B2`. Code is ISO 639-3, LEVEL is a CEFR level.
 */
const CommunicationCellSchema = z
  .string()
  .optional()
  .transform((value, ctx): UserCommunication[] => {
    const result: UserCommunication[] = [];
    for (const entry of splitEntries(value ?? "")) {
      const [rawCode, ...flags] = entry.split(":").map((p) => p.trim());
      const code = rawCode.toLowerCase();
      if (!/^[a-z]{3}$/.test(code)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Communication "${entry}": language must be a 3-letter ISO 639-3 code (e.g. eng)`,
        });
        continue;
      }
      const item: UserCommunication = {
        language: { code, system: USER_LANGUAGE_SYSTEM },
        preferred: false,
        proficiency: null,
      };
      for (const flag of flags) {
        const level = flag.toUpperCase();
        if (flag.toLowerCase() === "preferred") {
          item.preferred = true;
        } else if ((CEFR_LEVELS as readonly string[]).includes(level)) {
          item.proficiency = level as UserCommunication["proficiency"];
        } else {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Communication "${entry}": "${flag}" must be "preferred" or a CEFR level (${CEFR_LEVELS.join(", ")})`,
          });
        }
      }
      result.push(item);
    }
    return result;
  });

export interface QualificationCell {
  registration_number: string;
  issuer: string;
  degree_code: string;
}

/**
 * Qualification cell: `registration_number|issuer|degree_code` per
 * qualification, e.g. `KMC-123|Kerala Medical Council|mbbs`. Degree codes are
 * checked against the server's degree list in validateRows.
 */
const QualificationCellSchema = z
  .string()
  .optional()
  .transform((value, ctx): QualificationCell[] => {
    const result: QualificationCell[] = [];
    for (const entry of splitEntries(value ?? "")) {
      const parts = entry.split("|").map((p) => p.trim());
      if (parts.length !== 3 || parts.some((p) => !p)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Qualification "${entry}": expected registration_number|issuer|degree`,
        });
        continue;
      }
      result.push({
        registration_number: parts[0],
        issuer: parts[1],
        degree_code: parts[2].toLowerCase(),
      });
    }
    return result;
  });

// ─── Zod Schema ────────────────────────────────────────────────────
export const UserRowSchema = z.object({
  prefix: z.string().max(10, "Prefix must be at most 10 characters").optional(),
  suffix: z.string().max(50, "Suffix must be at most 50 characters").optional(),
  firstName: z.string().min(1, "First name is required"),
  lastName: z.string().min(1, "Last name is required"),
  email: z.string().email("Invalid email format"),
  phoneNumber: z.string().min(1, "Phone number is required"),
  gender: GenderSchema,
  password: z.string().min(8, "Password must be at least 8 characters"),
  username: z.string().min(1, "Username is required"),
  geoOrganization: z.string().optional(),
  communication: CommunicationCellSchema,
  qualification: QualificationCellSchema,
  role_orgs: z.array(z.string()).optional(),
});

export type UserRow = z.infer<typeof UserRowSchema>;

// ─── API Payload Transformer ───────────────────────────────────────
export function toUserCreatePayload(
  row: UserRow,
  degreeSystems: Record<string, string> = {},
): UserCreate {
  // Normalize phone number to include country code
  const phoneNumber = row.phoneNumber.startsWith("+")
    ? row.phoneNumber
    : `+91${row.phoneNumber}`;

  // Normalize username
  const username = row.username
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "_");

  return {
    username,
    prefix: row.prefix || undefined,
    suffix: row.suffix || undefined,
    email: row.email.trim(),
    first_name: row.firstName.trim(),
    last_name: row.lastName.trim(),
    gender: row.gender,
    password: row.password.trim(),
    phone_number: phoneNumber,
    geo_organization: row.geoOrganization?.trim() || undefined,
    communication: row.communication,
    qualification: row.qualification.map((q) => ({
      registration_number: q.registration_number,
      issuer: q.issuer,
      degree: { code: q.degree_code, system: degreeSystems[q.degree_code] },
    })),
    role_orgs: [],
  };
}

// ─── Sample CSV ────────────────────────────────────────────────────
export const USER_SAMPLE_CSV = {
  headers: [
    "Prefix",
    "First Name",
    "Last Name",
    "Email",
    "Phone Number",
    "Gender",
    "Password",
    "Username",
    "Geo Organization",
    "Suffix",
    "Communication",
    "Qualification",
  ],
  rows: [
    [
      "Dr.",
      "John",
      "Doe",
      "john.doe@example.com",
      "+919876543210",
      "male",
      "SecurePass123!",
      "johndoe",
      "",
      "MD",
      "eng:preferred:C2;hin:B2",
      "KMC-12345|Kerala Medical Council|mbbs",
    ],
  ],
};

// ─── Parse Row ─────────────────────────────────────────────────────
export function parseUserRow(
  row: string[],
  headerIndices: Record<string, number>,
): Record<string, unknown> {
  return {
    prefix: row[headerIndices.prefix]?.trim() ?? "",
    firstName: row[headerIndices.firstName]?.trim() ?? "",
    lastName: row[headerIndices.lastName]?.trim() ?? "",
    email: row[headerIndices.email]?.trim() ?? "",
    phoneNumber: row[headerIndices.phoneNumber]?.trim() ?? "",
    gender: row[headerIndices.gender]?.trim().toLowerCase() ?? "",
    password: row[headerIndices.password]?.trim() ?? "",
    username: row[headerIndices.username]?.trim() ?? "",
    geoOrganization: row[headerIndices.geoOrganization]?.trim() || undefined,
    suffix: row[headerIndices.suffix]?.trim() || undefined,
    communication: row[headerIndices.communication]?.trim() || undefined,
    qualification: row[headerIndices.qualification]?.trim() || undefined,
  };
}
