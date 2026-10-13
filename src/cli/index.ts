#!/usr/bin/env bun
import { AUTH_COMMANDS, runAuthCommand, type AuthCommand } from "#lyn/cli/auth";
import { DB_COMMANDS, runDbCommand, type DbCommand } from "#lyn/cli/db";
import { EXIT_CODE } from "#lyn/cli/exit-code";

const USAGE = `Usage: lyn db <command> [drizzle-kit flags]
       lyn auth <generate | promote <email> [role]>

Commands:
  db generate     Write the SQL migrations for your schema changes
  db migrate      Apply the pending migrations to DATABASE_URL
  db studio       Open Drizzle Studio on DATABASE_URL
  auth generate   Write the Drizzle tables your auth config needs
  auth promote    Give a user a role (default admin) in DATABASE_URL`;

const isDbCommand = (command: string | undefined): command is DbCommand =>
  DB_COMMANDS.includes(command as DbCommand);

const isAuthCommand = (command: string | undefined): command is AuthCommand =>
  AUTH_COMMANDS.includes(command as AuthCommand);

const run = async ([group, command, ...args]: string[]): Promise<number> => {
  if (group === "--help" || group === "-h") {
    console.log(USAGE);
    return EXIT_CODE.SUCCESS;
  }
  if (group === "db" && isDbCommand(command))
    return runDbCommand(command, args, process.cwd());
  if (group === "auth" && isAuthCommand(command)) return runAuthCommand(command, args, process.cwd());
  console.error(USAGE);
  return EXIT_CODE.FAILURE;
};

try {
  process.exitCode = await run(Bun.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = EXIT_CODE.FAILURE;
}
