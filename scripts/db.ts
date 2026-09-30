/** pnpm db:migrate | pnpm db:seed — idempotent. */
import { dbPath, loadRootEnv, openDb, seedOpportunity } from "@oe/core";

loadRootEnv();
const cmd = process.argv[2];
const db = openDb(dbPath()); // applies migrations
if (cmd === "migrate") {
  console.log(`migrations applied: ${dbPath()}`);
} else if (cmd === "seed") {
  const { opportunity, created } = seedOpportunity(db);
  console.log(created ? `seeded #${opportunity.id} "${opportunity.title}" (VERIFIED)` : `seed already present (#${opportunity.id})`);
} else {
  console.error("usage: tsx scripts/db.ts migrate|seed");
  process.exit(1);
}
db.$client.close();
