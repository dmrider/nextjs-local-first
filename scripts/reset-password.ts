/**
 * Resets an existing user's password in place. Use when the password is
 * lost but you either have DB access or are already signed in via another
 * session/device — there's no self-service "forgot password" flow.
 *
 * Usage: pnpm reset-password <username> <new-password>
 */
import "dotenv/config";
import { runMigrations } from "../src/lib/db/migrate";
import { withTransaction } from "../src/lib/db/client";
import { clearLoginState, loginKey } from "../src/lib/auth/lockout";
import { cliActor, recordAudit } from "../src/lib/audit/audit";
import { getUserByUsername, setPassword } from "../src/lib/auth/users";
import { hashPassword } from "../src/lib/auth/password";

async function main() {
  const [username, password] = process.argv.slice(2);
  if (!username || !password) {
    console.error("Usage: pnpm reset-password <username> <new-password>");
    process.exit(1);
  }
  if (password.length < 8) {
    console.error("Password must be at least 8 characters.");
    process.exit(1);
  }

  runMigrations();

  const user = getUserByUsername(username);
  if (!user) {
    console.error(`User "${username}" not found.`);
    process.exit(1);
  }

  const passwordHash = await hashPassword(password);
  withTransaction(() => {
    // Ends the user's open sessions and clears a sign-in lockout, so this also
    // recovers an Admin who locked themselves out. The password is the one you
    // typed, so it does not force a change.
    setPassword(user.id, passwordHash, { mustChange: false });
    clearLoginState(loginKey(user.username));
    recordAudit({
      actor: cliActor("reset-password"),
      action: "user.password_reset",
      summary: `Reset the password of ${user.username} from the command line`,
      subject: { type: "user", id: user.id },
    });
  });

  console.log(`Password reset for user "${user.username}" (${user.id}).`);
}

main();
