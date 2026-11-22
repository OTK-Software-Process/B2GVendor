// Seeds the throwaway database the DAST scan (OWASP ZAP, docker/security/dast.sh) runs
// against: the perf data set (perf/seed.ts: sites, tags, works, vendors, admins) so the
// pages and API answers have real content, plus a signed-in Super Admin session for the
// authenticated part of the scan. Writes the ids and the session cookie to the state
// file given -- a temporary file the scan script deletes, never something in the repo.
//
//   npx tsx tests/dast/seed.ts mongodb://127.0.0.1:27517/b2g-dast-perf <state.json>
//
// The database name must contain "perf": perf/seed.ts drops the database it seeds.
import { promises as fs } from 'node:fs';
import mongoose from 'mongoose';
import { seedPerfData } from '../../perf/seed';

async function main(): Promise<void> {
  const [uri, stateFile] = process.argv.slice(2);
  if (!uri || !stateFile) throw new Error('Usage: tsx tests/dast/seed.ts <mongodb-uri> <state.json>');

  const perfStateFile = `${stateFile}.perf.json`;
  const perf = await seedPerfData(uri, { works: 3000, vendors: 40, admins: 3, stateFile: perfStateFile });
  await fs.rm(perfStateFile, { force: true });

  const { Account } = await import('../../src/models/account.model');
  const { Session, issueSessionToken, SESSION_TTL_MS } = await import('../../src/models/session.model');
  const { sessionCookieName } = await import('../../src/config/cookie');
  const { env } = await import('../../src/config/env');

  const superadmin = await Account.findOne({ role: 'superadmin' }).lean();
  const admin = await Account.findOne({ role: 'admin' }).lean();
  const vendor = await Account.findOne({ role: 'user' }).lean();
  if (!superadmin || !admin || !vendor) throw new Error('The perf seed did not create the expected accounts');

  // A full (not challenge) session, as after a completed sign-in. The scan's API runs in
  // production mode, so the cookie carries the __Host- prefix.
  const { raw, tokenHash } = issueSessionToken();
  await Session.create({ accountId: superadmin._id, tokenHash, expiresAt: new Date(Date.now() + SESSION_TTL_MS) });

  const state = {
    cookie: `${sessionCookieName(env.SESSION_COOKIE_NAME, true)}=${raw}`,
    workId: perf.workIds[0],
    siteId: perf.siteIds[0],
    tagId: perf.tagIds.category[0],
    vendorId: String(vendor._id),
    adminId: String(admin._id),
    superadminId: String(superadmin._id),
    searchTerm: perf.searchTerms[0],
    counts: perf.counts
  };
  await fs.writeFile(stateFile, JSON.stringify(state, null, 2));
  console.log(`Seeded ${JSON.stringify(perf.counts)} and a Super Admin session.`);
}

main()
  .then(() => mongoose.disconnect())
  .catch(async err => {
    console.error(err);
    await mongoose.disconnect().catch(() => undefined);
    process.exit(1);
  });
