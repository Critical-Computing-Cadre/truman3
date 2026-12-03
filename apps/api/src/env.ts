import { z } from "zod";

const LOCAL_PARTICIPANT_APP = "http://localhost:5180";
const LOCAL_ADMIN_APP = "http://localhost:5181/admin/";

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  PORT: z.coerce.number().int().positive().default(3000),
  /** Where browsers fetch study images from, or "/" for the same address as the page (ADR 74). */
  MEDIA_PUBLIC_URL: z.union([z.url(), z.literal("/")]),
  NODE_ENV: z.string().optional(),
  /** How many proxies of ours add to X-Forwarded-For. See client-address.ts. */
  TRUSTED_PROXIES: z.coerce.number().int().nonnegative().default(0),
  LOGIN_ATTEMPTS_PER_MINUTE: z.coerce.number().int().positive().default(10),
  /**
   * The most database connections this copy of the API opens at once (ADR 123). With several
   * copies, this times the most copies has to stay under what the database allows.
   */
  DATABASE_POOL_SIZE: z.coerce.number().int().positive().default(10),
  /** Encrypts Prolific tokens and labs' own Claude keys. Without it, both are turned off. */
  TRUMAN_SECRET_KEY: z.string().optional(),
  PROLIFIC_API_URL: z.url().optional(),
  /** Lets Christof's actors write live with Claude. Without it, beats use their fallback lines. */
  ANTHROPIC_API_KEY: z.string().optional(),
  /** The participant app's public address, used in study links and the link Prolific sends people to. */
  PARTICIPANT_APP_URL: z.url().optional(),
  /**
   * The address email to researchers comes from, such as "Truman <no-reply@example.org>", on a
   * domain verified in Amazon SES. Without it, email is printed in development and not sent
   * otherwise. ADR 72.
   */
  MAIL_FROM: z.string().optional(),
  /** The AWS region SES sends from. */
  MAIL_REGION: z.string().default("us-east-1"),
  /** For browser tests only: email is written to this file instead of being sent. */
  TEST_MAIL_OUTBOX: z.string().optional(),
  /** The admin app's public address, for links in email. Defaults to beside the participant app. */
  ADMIN_APP_URL: z.url().optional(),
  /**
   * Domains studies can run at instead of PARTICIPANT_APP_URL, separated by commas, such as
   * "eatsnap.love,clickbright.com". Each has to reach this server over HTTPS. ADR 74.
   */
  PARTICIPANT_DOMAINS: z.string().default(""),
  /** The participant domain a study gets if it hasn't chosen. Leave out for PARTICIPANT_APP_URL. */
  PARTICIPANT_DOMAIN_DEFAULT: z.string().optional(),
  /** "true" makes this a hosted Truman: labs apply, and an operator approves them. ADR 70. */
  HOSTED: z.enum(["true", "false"]).default("false"),
  /**
   * "rekognition" scans each photo a participant uploads with Amazon Rekognition, which needs the
   * photos in S3 and permission to call it. ADR 79.
   */
  PHOTO_SCANNING: z.enum(["off", "rekognition"]).default("off"),
  /**
   * "kms" gives each lab its own key in AWS KMS when it first opens a study to participants, and
   * stores recruitment IDs, IP addresses, and uploaded photos under it. ADR 82.
   */
  LAB_KEYS: z.enum(["off", "kms"]).default("off"),
  /** With LAB_KEYS=kms: the roles that may use a lab's key, as ARNs, this server's own first. */
  LAB_KEY_ROLES: z.string().default(""),
  /** With LAB_KEYS=kms: what keys are tagged and named with, such as "truman3-production". */
  LAB_KEY_STAGE: z.string().default("truman3"),
  /**
   * What AWS sends with each report that a lab's key was used or changed, so nobody else can send
   * one. Without it this server takes no such reports. ADR 83.
   */
  KEY_EVENTS_HOOK_KEY: z.string().min(20).optional(),
  /** "true" has the server set up the example studies as demos anyone can open. ADR 78. */
  DEMO_STUDIES: z.enum(["true", "false"]).default("false"),
  /**
   * "true" makes this a simulation copy: a Truman for simulated worlds, each on a clock its caller
   * moves, with models playing the participants. Never one that real people are sent to. ADR 116.
   */
  SIMULATION: z.enum(["true", "false"]).default("false"),
  /** With SIMULATION: "true" lets a model write the cast's improvised lines there. */
  SIMULATION_WRITER: z.enum(["true", "false"]).default("false"),
});

/** Reads the server's settings. Throws rather than start with a setting that can't work. */
export function parseServerEnv(env: NodeJS.ProcessEnv) {
  const parsed = envSchema.parse(env);
  if (env.NODE_ENV === "production" && !parsed.PARTICIPANT_APP_URL) {
    // The local default would put a localhost link in front of researchers and participants.
    throw new Error("PARTICIPANT_APP_URL isn't set. See docs/guides/deploying.md.");
  }
  if (parsed.SIMULATION === "true" && parsed.HOSTED === "true") {
    // A hosted Truman has real participants, and a simulation copy has models playing them.
    throw new Error(
      "SIMULATION and HOSTED are both on. A simulation copy is its own Truman, with its own database, that no participant is sent to. Start it with pnpm simulation.",
    );
  }
  return {
    ...parsed,
    PARTICIPANT_APP_URL: parsed.PARTICIPANT_APP_URL ?? LOCAL_PARTICIPANT_APP,
    ADMIN_APP_URL:
      parsed.ADMIN_APP_URL ??
      // Locally the admin app has its own port. Deployed, it's under /admin/ at the same address.
      (parsed.PARTICIPANT_APP_URL && env.NODE_ENV !== "development"
        ? new URL("/admin/", parsed.PARTICIPANT_APP_URL).toString()
        : LOCAL_ADMIN_APP),
    HOSTED: parsed.HOSTED === "true",
    DEMO_STUDIES: parsed.DEMO_STUDIES === "true",
    SIMULATION: parsed.SIMULATION === "true",
    SIMULATION_WRITER: parsed.SIMULATION_WRITER === "true",
    PARTICIPANT_DOMAINS: parsed.PARTICIPANT_DOMAINS.split(",")
      .map((domain) => domain.trim().toLowerCase())
      .filter(Boolean),
    PARTICIPANT_DOMAIN_DEFAULT:
      parsed.PARTICIPANT_DOMAIN_DEFAULT?.trim().toLowerCase() || undefined,
  };
}
