import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { connectedAsOwner, createDb } from "@truman3/db";
import { parseSecretKey } from "@truman3/recruit";
import { createStorage, storageConfigFromEnv } from "@truman3/storage";
import { anthropicWriter } from "@truman3/writer";
import { startReminding } from "./admin/reminders.ts";
import { giveUpSimulations } from "./admin/simulations.ts";
import { createAi } from "./ai.ts";
import { createApp } from "./app.ts";
import { forwardedAddress } from "./client-address.ts";
import { worldClock } from "./commons/world-clock.ts";
import { hasSimulatedWorlds } from "./commons/worlds.ts";
import { offerExamples, setUpDemos, startClearingDemoVisits } from "./demos.ts";
import { parseServerEnv } from "./env.ts";
import { describeError, inBackground } from "./errors.ts";
import { createLabKeys } from "./lab-keys.ts";
import { kmsKeyService } from "./lab-keys-kms.ts";
import { createLive } from "./live.ts";
import { consoleMailer, fileMailer, sesMailer, unsentMailer } from "./mail.ts";
import { expoPush, startPushing } from "./push.ts";
import { createRateLimiter } from "./rate-limit.ts";
import { rekognitionScanner } from "./scanning.ts";

const env = parseServerEnv(process.env);
const logFullErrors = env.NODE_ENV === "development";

const database = createDb(env.DATABASE_URL, { poolSize: env.DATABASE_POOL_SIZE });
if (env.NODE_ENV === "production" && (await connectedAsOwner(database.db))) {
  // The rules that protect a study's data don't hold against the owner. See ADR 21.
  console.error(
    "DATABASE_URL logs in as a database owner. Use the login from the database update instead. See docs/guides/deploying.md.",
  );
  process.exit(1);
}
if (!env.SIMULATION && (await hasSimulatedWorlds(database.db))) {
  // Those worlds are on clocks their caller moves, and this server would read them on the real time.
  console.error(
    "This database holds simulated worlds, so it's a simulation copy's (ADR 116). Start it with `pnpm simulation`, or point DATABASE_URL at your Truman's own database.",
  );
  process.exit(1);
}
const storageConfig = storageConfigFromEnv();
const storage = createStorage(storageConfig);
// Looks at each photo a participant uploads (ADR 79).
const scanner =
  env.PHOTO_SCANNING === "rekognition"
    ? rekognitionScanner({ region: storageConfig.region, bucket: storageConfig.bucket })
    : undefined;
await storage.ensureBucket();
/** Generous, since many participants can share one address on a campus network. */
const ENTRY_ATTEMPTS_PER_MINUTE = 120;
/**
 * How many times more often one address can try researchers' logins than one address can try one
 * email. A class, a workshop, or a whole lab can sign in from the same address at once.
 */
const LOGINS_PER_ADDRESS_MULTIPLE = 6;

// Each lab's own key, for what ties its data to real people (ADR 82).
const labKeys =
  env.LAB_KEYS === "kms"
    ? createLabKeys(
        kmsKeyService({
          region: storageConfig.region,
          stage: env.LAB_KEY_STAGE,
          mayUse: env.LAB_KEY_ROLES.split(",")
            .map((role) => role.trim())
            .filter(Boolean),
        }),
      )
    : undefined;

// The host's key, and on a hosted Truman each lab's own, chosen for each study (ADR 71).
const hostWriter = createAi({
  db: database.db,
  host: env.ANTHROPIC_API_KEY ? anthropicWriter(env.ANTHROPIC_API_KEY) : null,
  hosted: env.HOSTED,
  secretKey: parseSecretKey(env.TRUMAN_SECRET_KEY),
});

// Email to researchers (ADR 72).
const mailer = env.TEST_MAIL_OUTBOX
  ? fileMailer(env.TEST_MAIL_OUTBOX)
  : env.MAIL_FROM
    ? sesMailer({ region: env.MAIL_REGION, from: env.MAIL_FROM })
    : env.NODE_ENV === "development"
      ? consoleMailer()
      : unsentMailer();

// A simulation copy uses rehearsed and fallback lines unless it's told a model may write (ADR 116).
const writer = env.SIMULATION && !env.SIMULATION_WRITER ? null : hostWriter;

const live = createLive({ db: database.db, writer });

const app = createApp({
  live,
  // Counted in the database, so they hold however many copies of the API run (ADR 123).
  allowEntryAttempt: createRateLimiter(database.db, {
    name: "entry",
    max: ENTRY_ATTEMPTS_PER_MINUTE,
    windowMs: 60_000,
  }),
  allowLoginAttempt: createRateLimiter(database.db, {
    name: "login",
    max: env.LOGIN_ATTEMPTS_PER_MINUTE,
    windowMs: 60_000,
  }),
  allowLoginFromAddress: createRateLimiter(database.db, {
    name: "login-address",
    max: env.LOGIN_ATTEMPTS_PER_MINUTE * LOGINS_PER_ADDRESS_MULTIPLE,
    windowMs: 60_000,
  }),
  pingDatabase: database.ping,
  logFullErrors,
  db: database.db,
  storage,
  scanner,
  labKeys,
  keyEventsHookKey: env.KEY_EVENTS_HOOK_KEY,
  ownRole: env.LAB_KEY_ROLES.split(",")[0]?.trim() || undefined,
  mediaPublicUrl: env.MEDIA_PUBLIC_URL,
  secureCookies: env.NODE_ENV !== "development",
  participantAppUrl: env.PARTICIPANT_APP_URL,
  participantDomains: env.PARTICIPANT_DOMAINS,
  participantDomainDefault: env.PARTICIPANT_DOMAIN_DEFAULT,
  hosted: env.HOSTED,
  simulation: env.SIMULATION,
  // A simulated world has a time of its own, which this clock answers with (ADR 116).
  ...(env.SIMULATION ? { clock: worldClock(() => new Date()) } : {}),
  secretKey: env.TRUMAN_SECRET_KEY,
  mailer,
  adminAppUrl: env.ADMIN_APP_URL,
  writer,
  prolific: {
    secretKey: env.TRUMAN_SECRET_KEY,
    apiUrl: env.PROLIFIC_API_URL,
    participantAppUrl: env.PARTICIPANT_APP_URL,
  },
  getClientIp: (c) => {
    return (
      forwardedAddress(c.req.header("x-forwarded-for"), env.TRUSTED_PROXIES) ??
      getConnInfo(c).remote.address
    );
  },
});

// Push notifications for participants in the app (ADR 66). Only studies that turn push on use it.
// A simulation copy has nobody to notify, and its worlds aren't on the real time (ADR 116).
const stopPushing = env.SIMULATION
  ? () => {}
  : startPushing({ db: database.db, writer, send: expoPush });
// Reminders to come back, through Prolific, for studies that turn them on (ADR 90).
const stopReminding = startReminding({
  db: database.db,
  labKeys,
  participantDomains: env.PARTICIPANT_DOMAINS,
  participantDomainDefault: env.PARTICIPANT_DOMAIN_DEFAULT,
  prolific: {
    secretKey: env.TRUMAN_SECRET_KEY,
    apiUrl: env.PROLIFIC_API_URL,
    participantAppUrl: env.PARTICIPANT_APP_URL,
  },
});
// Live updates for shared worlds (ADR 68).
const stopLive = env.SIMULATION ? () => {} : live.start();

const server = serve({ fetch: app.fetch, port: env.PORT }, ({ port }) => {
  console.log(`API listening on http://localhost:${port}`);
  if (env.SIMULATION) {
    console.log("This is a simulation copy, for simulated worlds. Don't send participants to it.");
  }
});

// The example studies, for anyone to try (ADR 78). After the server is up, so a slow upload of
// their pictures can't hold up a deploy's health check.
if (env.DEMO_STUDIES) {
  setUpDemos({ db: database.db, storage })
    .then(() => offerExamples({ db: database.db, storage }))
    .catch((error) => {
      console.error("Demos couldn't be set up:", describeError(error));
    });
}
// What demo visitors post is deleted after a week, as each demo's first page says.
const stopClearingDemos = env.DEMO_STUDIES
  ? startClearingDemoVisits({ db: database.db, storage })
  : () => {};

function shutdown() {
  stopPushing();
  stopReminding();
  stopLive();
  stopClearingDemos();
  // Before waiting for what's still connected, which can outlast the time there is to stop.
  inBackground("Marking simulations as stopped", giveUpSimulations(database.db));
  server.close(async () => {
    storage.close();
    await database.close();
    process.exit(0);
  });
}

// Node would print these in full, which can include what a query was given. See errors.ts.
if (!logFullErrors) {
  for (const event of ["uncaughtException", "unhandledRejection"] as const) {
    process.on(event, (error) => {
      console.error(`${event}:`, describeError(error));
      process.exit(1);
    });
  }
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
