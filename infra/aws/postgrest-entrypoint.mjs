import { spawn } from "node:child_process";

const required = ["POSTGRES_HOST", "POSTGRES_DATABASE", "POSTGRES_USER", "POSTGRES_PASSWORD", "PGRST_JWT_SECRET"];
for (const name of required) {
  if (!process.env[name]) throw new Error(`${name} is required to start PostgREST.`);
}

const database = new URL(`postgresql://${encodeURIComponent(process.env.POSTGRES_USER)}:${encodeURIComponent(process.env.POSTGRES_PASSWORD)}@${process.env.POSTGRES_HOST}:${process.env.POSTGRES_PORT || "5432"}/${encodeURIComponent(process.env.POSTGRES_DATABASE)}`);
database.searchParams.set("sslmode", "require");
process.env.PGRST_DB_URI = database.toString();

const postgrest = spawn("/usr/local/bin/postgrest", [], { stdio: "inherit", env: process.env });
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => postgrest.kill(signal));
postgrest.on("error", (error) => {
  console.error("Could not start PostgREST:", error);
  process.exit(1);
});
postgrest.on("exit", (code, signal) => {
  process.exit(signal ? 1 : (code ?? 1));
});
