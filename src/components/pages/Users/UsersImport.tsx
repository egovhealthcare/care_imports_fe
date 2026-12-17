import { HttpError, request } from "@/apis/request";
import { ImportFlow } from "@/components/imports";
import {
  indexDegrees,
  languageResolver,
  parseUserRow,
  toUserCreatePayload,
  USER_HEADER_MAP,
  USER_REQUIRED_HEADERS,
  USER_SAMPLE_CSV,
  UserLookups,
  UserRow,
  UserRowSchema,
} from "@/components/pages/Users/utils";
import type { ImportConfig, ImportParams } from "@/internalTypes/importConfig";
import userApi from "@/types/user/userApi";
import { looseKey } from "@/Utils/columnGroups";
import { mutate } from "@/Utils/request/mutate";

/**
 * Check if a user already exists by username.
 */
async function checkUserExists(row: UserRow): Promise<string | undefined> {
  try {
    const user = await request(userApi.get, {
      pathParams: { username: row.username },
    });
    return user.id;
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) {
      return undefined;
    }
    throw error;
  }
}

// Degrees are configured per deployment, so read them from the server once.
let degreesPromise: Promise<UserLookups["degrees"]> | undefined;
function getDegrees(): Promise<UserLookups["degrees"]> {
  degreesPromise ??= request(userApi.degrees).then(indexDegrees, (error) => {
    degreesPromise = undefined;
    throw error;
  });
  return degreesPromise;
}

// care_fe serves its ISO 639-3 list (code → English name) as a static file.
let languagesPromise: Promise<UserLookups["languages"]> | undefined;
function getLanguages(): Promise<UserLookups["languages"]> {
  languagesPromise ??= fetch("/data/user-languages.json")
    .then((response) => (response.ok ? response.json() : undefined))
    .catch(() => undefined)
    .then(languageResolver);
  return languagesPromise;
}

async function getLookups(row: UserRow): Promise<Partial<UserLookups>> {
  const [languages, degrees] = await Promise.all([
    row.communication.length ? getLanguages() : undefined,
    row.qualification.length ? getDegrees() : undefined,
  ]);
  return { languages, degrees };
}

/**
 * Flag languages and qualification degrees that don't resolve.
 */
async function validateUserRows(rows: UserRow[]) {
  const errors: { identifier: string; reason: string }[] = [];
  const [languages, degrees] = await Promise.all([
    rows.some((row) => row.communication.length) ? getLanguages() : undefined,
    rows.some((row) => row.qualification.length) ? getDegrees() : undefined,
  ]);
  const allowedDegrees = [
    ...new Set(Object.values(degrees ?? {}).map((d) => d.display || d.code)),
  ];
  for (const row of rows) {
    for (const c of row.communication) {
      if (!languages?.(c.language)) {
        errors.push({
          identifier: row.username,
          reason: `Communication ${c.n}: unknown language "${c.language}". Use an English name (e.g. English, Hindi) or an ISO 639-3 code (e.g. eng, hin)`,
        });
      }
    }
    for (const q of row.qualification) {
      if (!degrees?.[looseKey(q.degree)]) {
        errors.push({
          identifier: row.username,
          reason: `Qualification ${q.n}: unknown degree "${q.degree}". Allowed: ${allowedDegrees.join(", ") || "(none configured)"}`,
        });
      }
    }
  }
  return errors;
}

/**
 * Create a new user from a validated row.
 */
async function createUser(row: UserRow, _params: ImportParams): Promise<void> {
  const payload = toUserCreatePayload(row, await getLookups(row));
  await mutate(userApi.create)(payload);
}

/** A group field as typed; invalid rows hold the raw { n, values } groups. */
const typedValue = (entry: object, field: string) =>
  String(
    (entry as Record<string, unknown>)[field] ??
      (entry as { values?: Record<string, string> }).values?.[field] ??
      "",
  );

/**
 * Configuration for the Users import flow.
 */
const usersImportConfig: ImportConfig<UserRow> = {
  resourceName: "User",
  resourceNamePlural: "Users",

  // Parsing
  requiredHeaders: USER_REQUIRED_HEADERS,
  headerMap: USER_HEADER_MAP,
  schema: UserRowSchema,
  parseRow: parseUserRow,

  // API operations
  checkExists: checkUserExists,
  validateRows: validateUserRows,
  createResource: createUser,
  // No updateResource - existing users are skipped

  // Execution
  batchSize: 1, // Sequential to avoid race conditions
  invalidateKeys: [["users"]],

  // UI
  description:
    "Upload a CSV file to create new users. Existing users will be skipped.",
  uploadHints: [
    "Expected columns: prefix, firstName, lastName, email, phoneNumber, gender, username, password",
    "Optional columns: geoOrganization, suffix, and numbered communication / qualification groups (N = 1-10, one value per cell)",
    "communication_N_language, communication_N_preferred, communication_N_proficiency: language as an English name or ISO 639-3 code (English or eng); preferred yes/no (blank = no); proficiency A1-C2 (optional)",
    "qualification_N_degree, qualification_N_registration_number, qualification_N_issuer: all three required per qualification; degree by name or code as offered by the server (MBBS or mbbs)",
  ],
  sampleCsv: USER_SAMPLE_CSV,

  reviewColumns: [
    { header: "Username", accessor: "username" },
    {
      header: "Name",
      accessor: (row) => `${row.firstName} ${row.lastName}`,
    },
    { header: "Email", accessor: "email" },
    {
      header: "Languages",
      accessor: (row) =>
        Array.isArray(row.communication)
          ? row.communication.map((c) => typedValue(c, "language")).join(", ")
          : "",
    },
    {
      header: "Qualifications",
      accessor: (row) =>
        Array.isArray(row.qualification)
          ? row.qualification.map((q) => typedValue(q, "degree")).join(", ")
          : "",
    },
  ],

  getRowIdentifier: (row) => row.username,
};

/**
 * Users import page using the generic ImportFlow component.
 */
export default function UsersImportPage() {
  return <ImportFlow config={usersImportConfig} />;
}
