/** Each place Truman runs, and what differs between them. Nothing here is a secret. */
export interface Stage {
  /** Used in every resource's name. */
  name: string;
  account: string;
  region: string;
  /**
   * Whether real participants' data can be here. It decides what happens to data if something is
   * removed, so that can't be forgotten: with this on, the database and media are kept.
   */
  holdsRealData: boolean;
  /**
   * Named so nothing has to ask AWS at build time. CloudFront can't reach use1-az3, and these names
   * map to different zones in each account, so check them. See docs/guides/deploying.md.
   */
  availabilityZones: [string, string];
  /** Fractions of a CPU, in 1024ths, and memory in MB, in a combination Fargate offers. */
  apiCpu: number;
  apiMemoryMb: number;
  /**
   * How many API containers run, or the fewest when `apiMaxTasks` lets more run. Zero stops them,
   * to save money or before a database update, and turns adding copies off.
   */
  apiTasks: number;
  /**
   * The most API containers that run when it's busy (ADR 123). A copy is added when their average
   * CPU stays over 60%, or each serves over 2,000 requests a minute, and taken away slowly once
   * it's quiet. This caps what the API can cost.
   */
  apiMaxTasks: number;
  /**
   * The most database connections each container opens. `mostDatabaseConnections` has to stay
   * within `DATABASE_CONNECTION_LIMITS` for the stage's database, which a test checks.
   */
  databasePoolSize: number;
  databaseStorageGb: number;
  /** Automatic database backups. These are for recovering from a failure. */
  backupDays: number;
  /**
   * The name of a Secrets Manager secret, made by hand, holding an Anthropic API key, so Christof's
   * actors can write live. Leave it out and improvised beats use their fallback lines. The key is
   * never in this file or the repo. See docs/guides/deploying.md.
   */
  anthropicKeySecret?: string;
  /** A hosted Truman, where labs apply and an operator approves them (ADR 70). */
  hosted: boolean;
  /**
   * The GitHub repository whose Actions may deploy this stage (ADR 88). The stack makes a role that
   * only a job in that repository, running in the GitHub environment named after this stage, can
   * take on. Leave it out and deploys are only ever run by a person.
   *
   * GitHub names a repository to AWS with its permanent numbers as well as its names, so a
   * repository that's renamed, or another made later with the same name, isn't taken for this one.
   * `gh api repos/<owner>/<name>/actions/oidc/customization/sub` prints the whole thing, as
   * "repo:<owner>@<ownerId>/<name>@<repositoryId>".
   */
  deployFrom?: { owner: string; ownerId: number; name: string; repositoryId: number };
  /**
   * Email to researchers through Amazon SES (ADR 72): the domain it's sent from, which this stack
   * sets up in SES, and the From address. Its DKIM records are printed after a deploy, to add
   * wherever the domain's DNS is. Leave it out and no email is sent.
   */
  mail?: {
    domain: string;
    from: string;
    /**
     * An address on that domain where people report security problems, such as
     * "security@example.org" (ADR 84). Mail to it goes to a topic whose subscribers are added by
     * hand. The domain's DNS has to be in a zone this stack has.
     */
    securityContact?: string;
    /**
     * An address on that domain where researchers ask for help, such as "support@example.org"
     * (ADR 87). It works the same way, with a topic of its own.
     */
    supportContact?: string;
  };
  /**
   * Addresses other than the one CloudFront gives out. Either a certificate made by hand, which
   * has to be in us-east-1, or a Route 53 zone in this account, where the stack makes the
   * certificate and the addresses' records itself (ADR 73).
   */
  domains?:
    | { names: [string, ...string[]]; certificateArn: string }
    | { names: [string, ...string[]]; hostedZone: { id: string; name: string } };
  /**
   * Domains that studies can run at, so participants don't see "research" in the address bar
   * (ADR 74). Each is a whole domain with its Route 53 zone in this account, where the stack makes
   * its certificate and records. The admin app and admin API don't answer at them. Needs `domains`
   * with a hosted zone.
   */
  participantDomains?: { name: string; hostedZoneId: string; default?: boolean }[];
  /**
   * The phone app that a study's join link opens, where someone has it installed (ADR 108). The
   * stage's addresses then answer the two questions phones ask before handing a link to an app.
   * None of this is secret: it's all served to anyone who asks. Leave it out, or either half, and
   * join links open in the browser as before.
   */
  app?: {
    android?: {
      /** The app's ID, like "edu.example.commons". TRUMAN_APP_ID when it was built. */
      package: string;
      /**
       * The SHA-256 fingerprint of each key the app is signed with, as colon-separated hex:
       * the one Expo holds (`eas credentials`), and Google's own if it's in the Play Store
       * (Play Console, App integrity).
       */
      certificates: [string, ...string[]];
    };
    apple?: {
      /** The Apple team's ID, a dot, and the app's ID, like "A1B2C3D4E5.edu.example.commons". */
      appIds: [string, ...string[]];
    };
  };
  /**
   * The public site, apps/site, at its own addresses (ADR 75). The first name is the site's
   * address. A name starting with "www." is sent to the same name without it.
   */
  site?: { names: [string, ...string[]]; hostedZone: { id: string; name: string } };
  /** The database's size. A small one has twice the memory of a micro. Defaults to micro. */
  databaseSize?: "micro" | "small";
  /**
   * Alarms, and a monthly budget, sent to an SNS topic the stack makes (ADR 73). Who gets them is
   * subscribed by hand, so no one's email is in the repo.
   */
  alerts?: { monthlyBudgetUsd: number };
}

/** Where this code lives. Only its Actions may deploy. */
const REPOSITORY = {
  owner: "Critical-Computing-Cadre",
  ownerId: 83366217,
  name: "truman3",
  repositoryId: 1441943190,
};

/**
 * The phone app, Commons, that join links open (ADR 108). The fingerprint is of the key Expo signs
 * it with. When it's in the Play Store, Google's goes here too. Staging names it as well, so the
 * files can be checked there before production, though the app only claims production's address.
 */
const COMMONS_APP: NonNullable<Stage["app"]> = {
  android: {
    package: "com.clikbrite.commons",
    certificates: [
      "E4:C6:C8:AC:6B:7D:9F:5A:76:72:48:7C:C1:2D:D5:C9:04:6F:80:B2:43:E4:C2:17:A5:7D:B0:EF:9E:4A:77:42",
    ],
  },
  apple: { appIds: ["2SY7CXG88J.com.clikbrite.commons"] },
};

/**
 * The connections each database size lets Truman open: RDS's `max_connections`, which it sets from
 * the instance's memory, less the 5 it keeps for administrators (`superuser_reserved_connections`
 * 3 and `reserved_connections` 2). Read from staging's micro (79) and production's small (181) on
 * 2026-12-03. Over this, the database refuses a connection and the request that needed it fails.
 */
export const DATABASE_CONNECTION_LIMITS = { micro: 74, small: 176 } as const;

/** What the deploy's database update and an admin task each open: the driver's 10. */
const ONE_OFF_TASK_CONNECTIONS = 10;

/**
 * The most database connections a stage could have open at once. That's at the worst moment: the
 * rule has added every copy it may, and a deploy is replacing them, which runs up to twice as many
 * (`maxHealthyPercent` 200), while the database update and an admin task run too.
 */
export function mostDatabaseConnections(stage: Stage): number {
  return 2 * stage.apiMaxTasks * stage.databasePoolSize + 2 * ONE_OFF_TASK_CONNECTIONS;
}

export const STAGES: Record<string, Stage> = {
  // No real participants. Everything here can be deleted.
  staging: {
    name: "staging",
    account: "966038456825",
    region: "us-east-1",
    holdsRealData: false,
    availabilityZones: ["us-east-1a", "us-east-1b"],
    // A whole CPU: a quarter of one ran flat out with 50 people in one shared world (ADR 69).
    apiCpu: 1024,
    apiMemoryMb: 2048,
    apiTasks: 1,
    apiMaxTasks: 3,
    databasePoolSize: 20,
    // The same size as production's, so load tests read the database fairly (ADR 123), and it
    // allows 20 connections per copy. A micro allows 9.
    databaseSize: "small",
    databaseStorageGb: 20,
    backupDays: 7,
    // So applying and approving can be tried here before production.
    hosted: true,
    deployFrom: REPOSITORY,
    app: COMMONS_APP,
    // Its own subdomain, so production can have truman-research.org itself.
    mail: {
      domain: "staging.truman-research.org",
      from: "Truman <no-reply@staging.truman-research.org>",
    },
    // Made by hand in this account and region. The key itself is never in the repo.
    anthropicKeySecret: "truman3-staging/anthropic-api-key",
  },
  // Real participants, so everything that holds their data is kept, even if the stack is removed.
  // Its own account, apart from staging (ADR 73).
  production: {
    name: "production",
    account: "935902555319",
    region: "us-east-1",
    holdsRealData: true,
    // use1-az1 and use1-az2 in this account.
    availabilityZones: ["us-east-1a", "us-east-1b"],
    apiCpu: 1024,
    apiMemoryMb: 2048,
    // Two, so one crashing or being replaced in a deploy never takes the site down (ADR 123).
    apiTasks: 2,
    apiMaxTasks: 4,
    databasePoolSize: 19,
    databaseStorageGb: 20,
    databaseSize: "small",
    backupDays: 30,
    // Made by hand in this account and region, before the first deploy.
    anthropicKeySecret: "truman3-production/anthropic-api-key",
    hosted: true,
    deployFrom: REPOSITORY,
    app: COMMONS_APP,
    mail: {
      domain: "truman-research.org",
      from: "Truman <no-reply@truman-research.org>",
      securityContact: "security@truman-research.org",
      supportContact: "support@truman-research.org",
    },
    // The zone was made by hand, and the domain's name servers point to it. truman-research.org
    // itself is kept for the public site.
    domains: {
      names: ["app.truman-research.org"],
      hostedZone: { id: "Z0760791OM9Y8AHGYNE6", name: "truman-research.org" },
    },
    site: {
      names: ["truman-research.org", "www.truman-research.org"],
      hostedZone: { id: "Z0760791OM9Y8AHGYNE6", name: "truman-research.org" },
    },
    // Registered in Social Design Lab's account, with its name servers pointing at this zone.
    // Studies go here unless they choose otherwise.
    participantDomains: [
      { name: "clikbrite.com", hostedZoneId: "Z033394513YLTT9F3EV6U", default: true },
    ],
    alerts: { monthlyBudgetUsd: 150 },
  },
};
