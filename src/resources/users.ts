import { z } from "zod";

import type { UserCreate, UserReadMinimal } from "@/types/user/user";
import userApi from "@/types/user/userApi";
import { writeRequest } from "@/Utils/batchWrites";

import {
  column,
  opt,
  zodParse,
  type CsvRecord,
  type ResourceSpec,
} from "./spec";

const PayloadSchema = z.object({
  first_name: z.string().min(1, "First name is required"),
  last_name: z.string().min(1, "Last name is required"),
  email: z.string().email("Invalid email format"),
  phone_number: z.string().min(4, "Phone number is required"),
  gender: z.enum(["male", "female", "transgender", "non_binary"]),
  password: z.string().min(8, "Password must be at least 8 characters"),
  username: z.string().min(1, "Username is required"),
});

const toPayload = (r: CsvRecord): UserCreate => ({
  username: r.username.toLowerCase().replace(/[^a-z0-9_-]/g, "_"),
  email: r.email,
  first_name: r.firstName,
  last_name: r.lastName,
  prefix: opt(r.prefix),
  gender: r.gender.toLowerCase() as UserCreate["gender"],
  password: r.password,
  phone_number:
    r.phoneNumber && !r.phoneNumber.startsWith("+")
      ? `+91${r.phoneNumber}`
      : r.phoneNumber,
  geo_organization: opt(r.geoOrganization),
  role_orgs: [],
});

export const users: ResourceSpec<UserReadMinimal, UserCreate> = {
  name: "User",
  plural: "Users",
  fileName: "users",
  description:
    "Upload a CSV file to create new users. Existing users will be skipped.",

  required: [
    "prefix",
    "firstName",
    "lastName",
    "email",
    "phoneNumber",
    "gender",
    "password",
    "username",
  ],
  optional: ["geoOrganization"],
  review: [
    { header: "Username", value: column("username") },
    {
      header: "Name",
      value: ({ record }) => `${record.firstName} ${record.lastName}`,
    },
    { header: "Email", value: column("email") },
  ],
  sample: [
    {
      prefix: "Dr.",
      firstName: "John",
      lastName: "Doe",
      email: "john.doe@example.com",
      phoneNumber: "+919876543210",
      gender: "male",
      password: "SecurePass123!",
      username: "johndoe",
    },
  ],

  keyColumn: "username",
  parse: (r) => {
    const payload = toPayload(r);
    const { errors } = zodParse(PayloadSchema, {
      ...payload,
      phone_number: r.phoneNumber,
    });
    return errors.length ? { errors } : { data: payload, errors };
  },

  listRequest: () => ({ route: userApi.list }),
  keyOf: (read) => read.username,
  // Passwords and emails can't be read back, so an export doesn't re-import as is
  toRecord: (read) => ({
    prefix: read.prefix ?? "",
    firstName: read.first_name,
    lastName: read.last_name,
    email: "",
    phoneNumber: read.phone_number,
    gender: read.gender,
    password: "",
    username: read.username,
    geoOrganization: "",
  }),
  write: ({ payload }, existing) =>
    existing ? undefined : writeRequest(userApi.create, undefined, payload),
};
