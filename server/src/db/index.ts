import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "../env.js";
import * as schema from "./schema.js";

const queryClient = postgres(env.databaseUrl, { max: 10 });

export const db = drizzle(queryClient, { schema });
export type Db = typeof db;
export { queryClient };
