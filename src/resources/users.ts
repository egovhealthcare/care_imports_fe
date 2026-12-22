import { z } from "zod";

import { request } from "@/apis/request";
import {
  CEFR_LEVELS,
  USER_LANGUAGE_SYSTEM,
  type UserCommunication,
  type UserCreate,
  type UserQualificationDegree,
  type UserReadMinimal,
} from "@/types/user/user";
import userApi from "@/types/user/userApi";
import { writeRequest } from "@/Utils/batchWrites";
import {
  columnGroupHeaders,
  looseKey,
  MAX_COLUMN_GROUPS,
  parseYesNo,
  readColumnGroups,
} from "@/Utils/columnGroups";

import {
  column,
  opt,
  zodParse,
  type CsvRecord,
  type ResourceSpec,
} from "./spec";

const COMMUNICATION_FIELDS = ["language", "preferred", "proficiency"] as const;
const QUALIFICATION_FIELDS = [
  "degree",
  "registration_number",
  "issuer",
] as const;

const PayloadSchema = z.object({
  prefix: z.string().max(10, "Prefix must be at most 10 characters").optional(),
  suffix: z.string().max(50, "Suffix must be at most 50 characters").optional(),
  first_name: z.string().min(1, "First name is required"),
  last_name: z.string().min(1, "Last name is required"),
  email: z.string().email("Invalid email format"),
  phone_number: z.string().min(4, "Phone number is required"),
  gender: z.enum(["male", "female", "transgender", "non_binary"]),
  password: z.string().min(8, "Password must be at least 8 characters"),
  username: z.string().min(1, "Username is required"),
});

/** Payload with languages and degrees as typed; write resolves them via ctx.lookups. */
function parse(r: CsvRecord) {
  const errors: string[] = [];
  const get = (h: string) => r[h];

  const communication = readColumnGroups(
    get,
    "communication",
    COMMUNICATION_FIELDS,
  ).map(({ n, values }): UserCommunication => {
    const issue = (msg: string) => errors.push(`Communication ${n}: ${msg}`);
    if (!values.language) issue("language is required");
    const preferred = parseYesNo(values.preferred);
    if (preferred === null)
      issue(`preferred must be yes or no, got "${values.preferred}"`);
    const proficiency = values.proficiency.toUpperCase();
    if (
      proficiency &&
      !(CEFR_LEVELS as readonly string[]).includes(proficiency)
    )
      issue(
        `unknown proficiency "${values.proficiency}". Allowed: ${CEFR_LEVELS.join(", ")}`,
      );
    return {
      language: { code: values.language, system: USER_LANGUAGE_SYSTEM },
      preferred: preferred ?? false,
      proficiency: (proficiency as UserCommunication["proficiency"]) || null,
    };
  });

  const qualification = readColumnGroups(
    get,
    "qualification",
    QUALIFICATION_FIELDS,
  ).map(({ n, values }) => {
    for (const field of QUALIFICATION_FIELDS) {
      if (!values[field])
        errors.push(
          `Qualification ${n}: ${field.replace("_", " ")} is required`,
        );
    }
    return {
      registration_number: values.registration_number,
      issuer: values.issuer,
      degree: { code: values.degree, system: "" },
    };
  });

  const payload: UserCreate = {
    username: r.username.toLowerCase().replace(/[^a-z0-9_-]/g, "_"),
    email: r.email,
    first_name: r.firstName,
    last_name: r.lastName,
    prefix: opt(r.prefix),
    suffix: opt(r.suffix),
    gender: r.gender.toLowerCase() as UserCreate["gender"],
    password: r.password,
    phone_number:
      r.phoneNumber && !r.phoneNumber.startsWith("+")
        ? `+91${r.phoneNumber}`
        : r.phoneNumber,
    geo_organization: opt(r.geoOrganization),
    communication,
    qualification,
    role_orgs: [],
  };
  return { payload, errors };
}

/**
 * care_fe serves its ISO 639-3 list ({ code: { name } }) as a static file.
 * Without it only 3-letter codes pass (the server still checks they exist).
 */
async function languageLookup(values: string[]) {
  const list: Record<string, { name: string }> | undefined = await fetch(
    "/data/user-languages.json",
  )
    .then((res) => (res.ok ? res.json() : undefined))
    .catch(() => undefined);
  const map = new Map<string, string>();
  if (!list) {
    for (const v of values)
      if (/^[a-z]{3}$/i.test(v)) map.set(looseKey(v), v.toLowerCase());
    return map;
  }
  for (const [code, { name }] of Object.entries(list))
    map.set(looseKey(name), code);
  for (const code of Object.keys(list)) map.set(code, code);
  return map;
}

/** looseKey(code or display) → code and system; codes win over displays. */
async function degreeLookups() {
  const degrees: UserQualificationDegree[] = await request(userApi.degrees);
  const code = new Map<string, string>();
  const system = new Map<string, string>();
  const ordered = [
    ...degrees.filter((d) => d.display).map((d) => [d.display!, d] as const),
    ...degrees.map((d) => [d.code, d] as const),
  ];
  for (const [key, d] of ordered) {
    code.set(looseKey(key), d.code);
    system.set(looseKey(key), d.system);
  }
  const allowed = [...new Set(degrees.map((d) => d.display || d.code))];
  return { code, system, allowed };
}

const groupRecord = <T>(
  prefix: string,
  fields: readonly string[],
  entries: T[] | undefined,
  cells: (entry: T) => string[],
) =>
  Object.fromEntries(
    Array.from({ length: MAX_COLUMN_GROUPS }, (_, i) => {
      const values = entries?.[i] ? cells(entries[i]) : [];
      return fields.map((f, j) => [`${prefix}_${i + 1}_${f}`, values[j] ?? ""]);
    }).flat(),
  );

const REQUIRED = [
  "prefix",
  "firstName",
  "lastName",
  "email",
  "phoneNumber",
  "gender",
  "password",
  "username",
];
const OPTIONAL = [
  "geoOrganization",
  "suffix",
  ...columnGroupHeaders("communication", COMMUNICATION_FIELDS),
  ...columnGroupHeaders("qualification", QUALIFICATION_FIELDS),
];

const toRecord = (read: UserReadMinimal): CsvRecord => ({
  prefix: read.prefix ?? "",
  firstName: read.first_name,
  lastName: read.last_name,
  email: "",
  phoneNumber: read.phone_number,
  gender: read.gender,
  username: read.username,
  geoOrganization: "",
  suffix: read.suffix ?? "",
  ...groupRecord(
    "communication",
    COMMUNICATION_FIELDS,
    read.communication,
    (c) => [c.language.code, c.preferred ? "yes" : "no", c.proficiency ?? ""],
  ),
  ...groupRecord(
    "qualification",
    QUALIFICATION_FIELDS,
    read.qualification,
    (q) => [q.degree.code, q.registration_number, q.issuer],
  ),
});

export const users: ResourceSpec<UserReadMinimal, UserCreate> = {
  name: "User",
  plural: "Users",
  fileName: "users",
  description:
    "Upload a CSV file to create new users. Existing users will be skipped. Languages can be an English name or ISO 639-3 code (English or eng); degrees a name or code offered by the server (MBBS or mbbs).",

  required: REQUIRED,
  optional: OPTIONAL,
  review: [
    { header: "Username", value: column("username") },
    {
      header: "Name",
      value: ({ record }) => `${record.firstName} ${record.lastName}`,
    },
    { header: "Email", value: column("email") },
    {
      header: "Languages",
      value: ({ payload }) =>
        payload?.communication?.map((c) => c.language.code).join(", ") ?? "",
    },
    {
      header: "Qualifications",
      value: ({ payload }) =>
        payload?.qualification?.map((q) => q.degree.code).join(", ") ?? "",
    },
  ],
  // geoOrganization is the UUID of a govt organization on your server
  sample: [
    {
      prefix: "Dr.",
      firstName: "Anita",
      lastName: "Menon",
      email: "anita.menon@example.com",
      phoneNumber: "+919876543210",
      gender: "female",
      password: "SecurePass123!",
      username: "anita_menon",
      suffix: "MD",
      communication_1_language: "English",
      communication_1_preferred: "yes",
      communication_1_proficiency: "C2",
      communication_2_language: "mal",
      communication_2_preferred: "no",
      communication_2_proficiency: "C1",
      qualification_1_degree: "MBBS",
      qualification_1_registration_number: "KMC-12345",
      qualification_1_issuer: "Kerala Medical Council",
      qualification_2_degree: "md",
      qualification_2_registration_number: "KMC-12345-PG",
      qualification_2_issuer: "Kerala Medical Council",
    },
    {
      prefix: "Mr.",
      firstName: "Rahul",
      lastName: "Sharma",
      email: "rahul.sharma@example.com",
      phoneNumber: "9876501234",
      gender: "male",
      password: "NursePass456!",
      username: "rahul_sharma",
      communication_1_language: "Hindi",
      communication_1_preferred: "yes",
      qualification_1_degree: "B.Sc Nursing",
      qualification_1_registration_number: "INC-98765",
      qualification_1_issuer: "Indian Nursing Council",
    },
    {
      prefix: "",
      firstName: "Priya",
      lastName: "Nair",
      email: "priya.nair@example.com",
      phoneNumber: "+919812345678",
      gender: "female",
      password: "FrontDesk789!",
      username: "priya_nair",
    },
  ],

  keyColumn: "username",
  parse: (r) => {
    const { payload, errors } = parse(r);
    errors.unshift(
      ...zodParse(PayloadSchema, { ...payload, phone_number: r.phoneNumber })
        .errors,
    );
    return errors.length ? { errors } : { data: payload, errors };
  },
  validate: async (rows) => {
    const groups = (record: CsvRecord) => ({
      communication: readColumnGroups(
        (h) => record[h],
        "communication",
        COMMUNICATION_FIELDS,
      ),
      qualification: readColumnGroups(
        (h) => record[h],
        "qualification",
        QUALIFICATION_FIELDS,
      ),
    });
    const all = rows.map((r) => ({ key: r.key, ...groups(r.record) }));
    const languages = all.flatMap((r) =>
      r.communication.map((c) => c.values.language),
    );
    const [language, degree] = await Promise.all([
      languages.length ? languageLookup(languages) : new Map<string, string>(),
      all.some((r) => r.qualification.length) ? degreeLookups() : undefined,
    ]);
    const errors = all.flatMap(({ key, communication, qualification }) =>
      [
        ...communication
          .filter((c) => !language.has(looseKey(c.values.language)))
          .map(
            (c) =>
              `Communication ${c.n}: unknown language "${c.values.language}". Use an English name (e.g. English, Hindi) or an ISO 639-3 code (e.g. eng, hin)`,
          ),
        ...qualification
          .filter((q) => !degree!.code.has(looseKey(q.values.degree)))
          .map(
            (q) =>
              `Qualification ${q.n}: unknown degree "${q.values.degree}". Allowed: ${degree!.allowed.join(", ") || "(none configured)"}`,
          ),
      ].map((reason) => ({ key, reason })),
    );
    return {
      errors,
      lookups: {
        language,
        degreeCode: degree?.code ?? new Map(),
        degreeSystem: degree?.system ?? new Map(),
      },
    };
  },

  listRequest: () => ({ route: userApi.list }),
  keyOf: (read) => read.username,
  exportNote:
    "Passwords and emails can't be read back, so fill them in before re-importing.",
  exportFiles: (items) => [
    {
      name: "users",
      headers: [...REQUIRED, ...OPTIONAL].filter((h) => h !== "password"),
      rows: items.map(toRecord),
    },
  ],
  toRecord,
  write: ({ payload }, existing, { lookups }) => {
    if (existing) return undefined;
    const resolve = (map: string, value: string, fallback = value) =>
      lookups?.[map]?.get(looseKey(value)) ?? fallback;
    return writeRequest(userApi.create, undefined, {
      ...payload,
      communication: payload.communication?.map((c) => ({
        ...c,
        language: { ...c.language, code: resolve("language", c.language.code) },
      })),
      qualification: payload.qualification?.map((q) => ({
        ...q,
        degree: {
          code: resolve("degreeCode", q.degree.code),
          system: resolve("degreeSystem", q.degree.code, ""),
        },
      })),
    });
  },
};
