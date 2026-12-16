import { HttpError, request } from "@/apis/request";
import { ImportFlow } from "@/components/imports";
import {
  parseUserRow,
  toUserCreatePayload,
  USER_HEADER_MAP,
  USER_REQUIRED_HEADERS,
  USER_SAMPLE_CSV,
  UserRow,
  UserRowSchema,
} from "@/components/pages/Users/utils";
import type { ImportConfig, ImportParams } from "@/internalTypes/importConfig";
import userApi from "@/types/user/userApi";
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
let degreesPromise: Promise<Record<string, string>> | undefined;
function getDegreeSystems(): Promise<Record<string, string>> {
  degreesPromise ??= request(userApi.degrees).then(
    (degrees) =>
      Object.fromEntries(degrees.map((d) => [d.code.toLowerCase(), d.system])),
    (error) => {
      degreesPromise = undefined;
      throw error;
    },
  );
  return degreesPromise;
}

/**
 * Flag qualification degrees the server does not offer.
 */
async function validateUserRows(rows: UserRow[]) {
  if (!rows.some((row) => row.qualification.length)) return [];
  const systems = await getDegreeSystems();
  const allowed = Object.keys(systems).join(", ") || "(none configured)";
  return rows.flatMap((row) =>
    row.qualification
      .filter((q) => !systems[q.degree_code])
      .map((q) => ({
        identifier: row.username,
        reason: `Unknown qualification degree "${q.degree_code}". Allowed: ${allowed}`,
      })),
  );
}

/**
 * Create a new user from a validated row.
 */
async function createUser(row: UserRow, _params: ImportParams): Promise<void> {
  const degreeSystems = row.qualification.length
    ? await getDegreeSystems()
    : {};
  const payload = toUserCreatePayload(row, degreeSystems);
  await mutate(userApi.create)(payload);
}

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
    "Optional columns: geoOrganization, suffix, communication, qualification",
    "communication: code[:preferred][:CEFR level] per language, separated by ';' (e.g. eng:preferred:C1;hin:B2). Codes are ISO 639-3; levels A1-C2",
    "qualification: registration_number|issuer|degree per qualification, separated by ';' (e.g. KMC-123|Kerala Medical Council|mbbs). Degree must be one the server offers",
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
        // Invalid rows keep the raw cell text.
        Array.isArray(row.communication)
          ? row.communication.map((c) => c.language.code).join(", ")
          : String(row.communication ?? ""),
    },
    {
      header: "Qualifications",
      accessor: (row) =>
        Array.isArray(row.qualification)
          ? row.qualification.map((q) => q.degree_code).join(", ")
          : String(row.qualification ?? ""),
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
