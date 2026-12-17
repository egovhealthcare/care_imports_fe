import { buildHeaderMapping } from "@/internalTypes/common";
import {
  CEFR_LEVELS,
  USER_LANGUAGE_SYSTEM,
  UserCommunication,
  UserCreate,
  UserQualificationDegree,
} from "@/types/user/user";
import {
  ColumnGroup,
  columnGroupHeaders,
  looseKey,
  parseYesNo,
  readColumnGroups,
} from "@/Utils/columnGroups";
import { z } from "zod";

// ─── Required & Optional Headers ───────────────────────────────────
export const COMMUNICATION_FIELDS = [
  "language",
  "preferred",
  "proficiency",
] as const;
export const QUALIFICATION_FIELDS = [
  "degree",
  "registration_number",
  "issuer",
] as const;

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
  ...columnGroupHeaders("communication", COMMUNICATION_FIELDS),
  ...columnGroupHeaders("qualification", QUALIFICATION_FIELDS),
];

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

// ─── Column groups ─────────────────────────────────────────────────
// One value per cell (communication_1_language, qualification_2_issuer, ...)
// so a stray separator can't shift values onto the wrong entry.

type GroupInput<F extends string> = ColumnGroup<F>[] | undefined;

/** Communication with the language as typed; resolved to a code against the language list. */
export interface CommunicationEntry {
  n: number;
  language: string;
  preferred: boolean;
  proficiency: UserCommunication["proficiency"];
}

/** Qualification with the degree as typed; resolved against the server's degrees. */
export interface QualificationEntry {
  n: number;
  degree: string;
  registration_number: string;
  issuer: string;
}

const CommunicationGroupsSchema = z
  .custom<GroupInput<(typeof COMMUNICATION_FIELDS)[number]>>()
  .transform((groups, ctx): CommunicationEntry[] =>
    (groups ?? []).flatMap(({ n, values }) => {
      const issue = (message: string) =>
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Communication ${n}: ${message}`,
        });
      if (!values.language) issue("language is required");
      const preferred = parseYesNo(values.preferred);
      if (preferred === null) {
        issue(`preferred must be yes or no, got "${values.preferred}"`);
      }
      const proficiency = values.proficiency.toUpperCase();
      if (
        proficiency &&
        !(CEFR_LEVELS as readonly string[]).includes(proficiency)
      ) {
        issue(
          `unknown proficiency "${values.proficiency}". Allowed: ${CEFR_LEVELS.join(", ")}`,
        );
      }
      return [
        {
          n,
          language: values.language,
          preferred: preferred ?? false,
          proficiency:
            (proficiency as UserCommunication["proficiency"]) || null,
        },
      ];
    }),
  );

const QualificationGroupsSchema = z
  .custom<GroupInput<(typeof QUALIFICATION_FIELDS)[number]>>()
  .transform((groups, ctx): QualificationEntry[] =>
    (groups ?? []).map(({ n, values }) => {
      for (const field of QUALIFICATION_FIELDS) {
        if (!values[field]) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Qualification ${n}: ${field.replace("_", " ")} is required`,
          });
        }
      }
      return { n, ...values };
    }),
  );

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
  communication: CommunicationGroupsSchema,
  qualification: QualificationGroupsSchema,
  role_orgs: z.array(z.string()).optional(),
});

export type UserRow = z.infer<typeof UserRowSchema>;

// ─── Lookups ───────────────────────────────────────────────────────
export interface UserLookups {
  /** Language name or ISO 639-3 code → code, undefined if unknown. */
  languages: (value: string) => string | undefined;
  /** looseKey(degree code or display) → degree. */
  degrees: Record<string, UserQualificationDegree>;
}

/** Index degrees by code and display name, so "MBBS", "mbbs" and "B.Sc Nursing" all match. */
export function indexDegrees(degrees: UserQualificationDegree[]) {
  const index: Record<string, UserQualificationDegree> = {};
  for (const degree of degrees) {
    if (degree.display) index[looseKey(degree.display)] = degree;
  }
  for (const degree of degrees) index[looseKey(degree.code)] = degree;
  return index;
}

/**
 * Language resolver from care_fe's ISO 639-3 list ({ code: { name } }), which
 * accepts a code or an English name in any case. Without the list, only
 * 3-letter codes pass (the server still checks they exist).
 */
export function languageResolver(
  list: Record<string, { name: string }> | undefined,
): UserLookups["languages"] {
  if (!list) {
    return (value) =>
      /^[a-z]{3}$/i.test(value.trim()) ? value.trim().toLowerCase() : undefined;
  }
  const byName = new Map(
    Object.entries(list).map(([code, { name }]) => [looseKey(name), code]),
  );
  return (value) => {
    const code = value.trim().toLowerCase();
    return code in list ? code : byName.get(looseKey(value));
  };
}

// ─── API Payload Transformer ───────────────────────────────────────
export function toUserCreatePayload(
  row: UserRow,
  lookups: Partial<UserLookups> = {},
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
    communication: row.communication.map((c) => ({
      language: {
        code: lookups.languages?.(c.language) ?? c.language,
        system: USER_LANGUAGE_SYSTEM,
      },
      preferred: c.preferred,
      proficiency: c.proficiency,
    })),
    qualification: row.qualification.map((q) => {
      const degree = lookups.degrees?.[looseKey(q.degree)];
      return {
        registration_number: q.registration_number,
        issuer: q.issuer,
        degree: {
          code: degree?.code ?? q.degree,
          system: degree?.system ?? "",
        },
      };
    }),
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
    "communication_1_language",
    "communication_1_preferred",
    "communication_1_proficiency",
    "communication_2_language",
    "communication_2_preferred",
    "communication_2_proficiency",
    "qualification_1_degree",
    "qualification_1_registration_number",
    "qualification_1_issuer",
    "qualification_2_degree",
    "qualification_2_registration_number",
    "qualification_2_issuer",
  ],
  rows: [
    [
      "Dr.",
      "Anita",
      "Menon",
      "anita.menon@example.com",
      "+919876543210",
      "female",
      "SecurePass123!",
      "anita_menon",
      // Geo organization is the UUID of a govt organization on your server.
      "",
      "MD",
      "English",
      "yes",
      "C2",
      "mal",
      "no",
      "C1",
      "MBBS",
      "KMC-12345",
      "Kerala Medical Council",
      "md",
      "KMC-12345-PG",
      "Kerala Medical Council",
    ],
    [
      "Mr.",
      "Rahul",
      "Sharma",
      "rahul.sharma@example.com",
      "9876501234",
      "male",
      "NursePass456!",
      "rahul_sharma",
      "",
      "",
      "Hindi",
      "yes",
      "",
      "",
      "",
      "",
      "B.Sc Nursing",
      "INC-98765",
      "Indian Nursing Council",
      "",
      "",
      "",
    ],
    [
      "",
      "Priya",
      "Nair",
      "priya.nair@example.com",
      "+919812345678",
      "female",
      "FrontDesk789!",
      "priya_nair",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
    ],
  ],
};

// ─── Parse Row ─────────────────────────────────────────────────────
export function parseUserRow(
  row: string[],
  headerIndices: Record<string, number>,
): Record<string, unknown> {
  const get = (header: string) => row[headerIndices[header]];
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
    communication: readColumnGroups(get, "communication", COMMUNICATION_FIELDS),
    qualification: readColumnGroups(get, "qualification", QUALIFICATION_FIELDS),
  };
}
