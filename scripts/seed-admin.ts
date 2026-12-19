/**
 * Bootstraps the first Admin account. Chicken-and-egg: managing users
 * requires an Admin to already be logged in, and there's no self-
 * registration, so the very first account has to come from somewhere
 * outside the UI.
 *
 * Usage: pnpm seed-admin <username> <password>
 */
import "dotenv/config";
import { runMigrations } from "../src/lib/db/migrate";
import { getUserByUsername, insertUser } from "../src/lib/auth/users";
import { hashPassword } from "../src/lib/auth/password";
import { withTransaction } from "../src/lib/db/client";
import { cliActor, recordAudit } from "../src/lib/audit/audit";

async function main() {
  const [username, password] = process.argv.slice(2);
  if (!username || !password) {
    console.error("Usage: pnpm seed-admin <username> <password>");
    process.exit(1);
  }
  if (password.length < 8) {
    console.error("Password must be at least 8 characters.");
    process.exit(1);
  }

  runMigrations();

  if (getUserByUsername(username)) {
    console.error(`User "${username}" already exists.`);
    process.exit(1);
  }

  const passwordHash = await hashPassword(password);
  const user = withTransaction(() => {
    const created = insertUser({ username, passwordHash, roles: ["Admin"] });
    recordAudit({
      actor: cliActor("seed-admin"),
      action: "user.create",
      summary: `Created user ${created.username} with Admin from the command line`,
      subject: { type: "user", id: created.id },
      details: { roles: ["Admin"] },
    });
    return created;
  });
  console.log(`Created admin user "${user.username}" (${user.id}) in the Admin group.`);
}

main();
