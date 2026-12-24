import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { hasErrors, type StudyIssue } from "@truman3/core";
import { createDb, schema } from "@truman3/db";
import { bundleVersion, savePackFromFolder } from "@truman3/drafts";
import { createStorage, storageConfigFromEnv } from "@truman3/storage";
import { exportStudy } from "@truman3/study-export";
import { convertLegacyStudy, loadStudyFolder } from "@truman3/study-files";
import {
  findStudyVersion,
  importStudyFolder,
  launchVersion,
  stopNewParticipants,
  withdrawParticipant,
} from "@truman3/study-import";
import { simulateStudy, testStudy } from "./test-study.ts";

const USAGE = `Usage:
  pnpm study validate <study folder>
  pnpm study test <study folder>
  pnpm study simulate <study folder> [participants] [--seed N] [--personas id,id --budget USD]
  pnpm study import <study folder>
  pnpm study add-pack <study folder> [name] [description]
  pnpm study launch <slug> [version]
  pnpm study stop <slug>
  pnpm study convert <old Truman repo> <new study folder> <slug>
  pnpm study export <slug> <folder> [--min-dwell-ms N] [--max-dwell-ms N] [--include-recruitment-ids]
  pnpm study bundle <slug> <folder> [version]
  pnpm study withdraw <slug> <recruitment ID> <your name> [reason]`;

/** Warnings are often repetitive, so past this many it shows a count instead of every one. */
const MAX_WARNINGS_SHOWN = 5;

function describe(issue: StudyIssue): string {
  const place = [issue.file, issue.row && `row ${issue.row}`, issue.line && `line ${issue.line}`]
    .filter(Boolean)
    .join(", ");
  return place ? `${place}: ${issue.message}` : issue.message;
}

function printIssues(issues: StudyIssue[]) {
  const errors = issues.filter((issue) => issue.severity === "error");
  const warnings = issues.filter((issue) => issue.severity === "warning");

  for (const issue of errors) {
    console.error(`Error: ${describe(issue)}`);
  }
  for (const issue of warnings.slice(0, MAX_WARNINGS_SHOWN)) {
    console.warn(`Warning: ${describe(issue)}`);
  }
  if (warnings.length > MAX_WARNINGS_SHOWN) {
    console.warn(`...and ${warnings.length - MAX_WARNINGS_SHOWN} more warnings.`);
  }
}

function validate(folder: string): number {
  const { definition, issues } = loadStudyFolder(folder);
  printIssues(issues);

  if (hasErrors(issues) || !definition) {
    console.error("\nThis study has errors, so it can't be imported yet.");
    return 1;
  }

  const { actors, posts, comments, reactions, settings, beats } = definition;
  console.log(
    `\n"${settings.title}" is valid: ${settings.conditions.arms.length} conditions, ${actors.length} actors, ${posts.length} posts, ${comments.length} comments, ${reactions.length} reactions${beats.length > 0 ? `, ${beats.length} beats` : ""}.`,
  );
  return 0;
}

async function importStudy(folder: string): Promise<number> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error("DATABASE_URL isn't set. Copy .env.example to .env.");
    return 1;
  }

  const database = createDb(databaseUrl);
  const storage = createStorage(storageConfigFromEnv());
  try {
    // A lab has one team, so new studies go there. A second team would need a way to choose.
    const teams = await database.db.select({ id: schema.teams.id }).from(schema.teams);
    const result = await importStudyFolder(database.db, storage, folder, {
      teamId: teams.length === 1 ? teams[0]?.id : undefined,
    });
    printIssues(result.issues);

    if (result.status === "failed") {
      console.error("\nThis study has errors, so it wasn't imported.");
      return 1;
    }
    if (result.status === "unchanged") {
      console.log(`\nNothing changed: this content is already version ${result.version}.`);
    } else {
      console.log(
        `\nSaved version ${result.version}, and uploaded ${result.mediaUploaded} images. It isn't open to participants until you run: pnpm study launch <slug> ${result.version}`,
      );
    }
    return 0;
  } finally {
    storage.close();
    await database.close();
  }
}

async function withdraw(slug: string, externalId: string, requestedBy: string, reason: string) {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error("DATABASE_URL isn't set. Copy .env.example to .env.");
    return 1;
  }

  const database = createDb(databaseUrl);
  const storage = createStorage(storageConfigFromEnv());
  try {
    const result = await withdrawParticipant(database.db, storage, {
      slug,
      externalId,
      reason,
      requestedBy,
    });
    if (result.status === "not-found") {
      console.error(`There's no participant with that ID in "${slug}". Nothing was changed.`);
      return 1;
    }
    console.log(
      `Deleted this participant's data: ${result.eventsDeleted} events and ${result.filesDeleted} uploaded files. This ID can't enter "${slug}" again.`,
    );
    return 0;
  } finally {
    storage.close();
    await database.close();
  }
}

async function changeLaunch(command: "launch" | "stop", slug: string, versionNumber?: number) {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error("DATABASE_URL isn't set. Copy .env.example to .env.");
    return 1;
  }

  const database = createDb(databaseUrl);
  try {
    const found = await findStudyVersion(database.db, slug, versionNumber);
    if (!found) {
      console.error(`There's no study or version like that for "${slug}".`);
      return 1;
    }
    if (command === "stop") {
      await stopNewParticipants(database.db, found.studyId, "command line");
      console.log(`"${slug}" is closed to new participants. People already in it can come back.`);
    } else {
      await launchVersion(database.db, found.studyId, found.versionId, "command line");
      console.log(`New participants in "${slug}" now get version ${found.version}.`);
    }
    return 0;
  } finally {
    await database.close();
  }
}

/**
 * Writes a saved version as a replication bundle (ADR 91): the study as it ran, as files in a
 * folder, to zip and deposit with a paper. The newest version unless one is named.
 */
async function bundle(slug: string, folder: string, versionNumber?: number) {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error("DATABASE_URL isn't set. Copy .env.example to .env.");
    return 1;
  }
  const database = createDb(databaseUrl);
  const storage = createStorage(storageConfigFromEnv());
  try {
    const found = await findStudyVersion(database.db, slug, versionNumber);
    const made = found ? await bundleVersion(database.db, storage, found.versionId) : null;
    if (!made) {
      console.error(`There's no saved version of "${slug}" to bundle.`);
      return 1;
    }
    for (const [name, bytes] of made.files) {
      const file = path.join(folder, name);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, bytes);
    }
    const { version, media, missingMedia } = made.bundle;
    console.log(
      `Wrote version ${version} of "${slug}" to ${folder}, with ${media.length} pictures.`,
    );
    if (missingMedia.length > 0) {
      console.warn(
        `${missingMedia.length} pictures couldn't be read, and are listed in the README.`,
      );
    }
    console.log("Zip the folder's contents to deposit it, or to load it in another Truman.");
    return 0;
  } finally {
    storage.close();
    await database.close();
  }
}

async function exportData(slug: string, folder: string, flags: string[]) {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error("DATABASE_URL isn't set. Copy .env.example to .env.");
    return 1;
  }

  const numberAfter = (flag: string) => {
    const index = flags.indexOf(flag);
    return index === -1 ? undefined : Number(flags[index + 1]);
  };

  const database = createDb(databaseUrl);
  try {
    const result = await exportStudy(database.db, slug, folder, {
      minDwellMs: numberAfter("--min-dwell-ms"),
      maxDwellMs: numberAfter("--max-dwell-ms"),
      includeRecruitmentIds: flags.includes("--include-recruitment-ids"),
    });
    if (result.status === "not-found") {
      console.error(`There's no study called "${slug}".`);
      return 1;
    }
    console.log(
      `Exported ${result.participants} participants and ${result.events} events to ${folder}. Start with codebook.md.`,
    );
    return 0;
  } finally {
    await database.close();
  }
}

/** Adds a study folder to the packs every team on this server can start from. */
async function addPack(folder: string, name?: string, description?: string): Promise<number> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error("DATABASE_URL isn't set. Copy .env.example to .env.");
    return 1;
  }

  const database = createDb(databaseUrl);
  const storage = createStorage(storageConfigFromEnv());
  try {
    const result = await savePackFromFolder(database.db, storage, folder, { name, description });
    if (result.status === "failed") {
      printIssues(result.issues);
      return 1;
    }
    console.log(
      result.status === "saved"
        ? `Added the pack "${result.name}".`
        : `That's already the pack "${result.name}".`,
    );
    return 0;
  } finally {
    storage.close();
    await database.close();
  }
}

const [command, ...args] = process.argv.slice(2);

if (command === "validate" && args[0]) {
  process.exitCode = validate(args[0]);
} else if (command === "test" && args[0]) {
  process.exitCode = await testStudy(args[0], printIssues);
} else if (command === "simulate" && args[0]) {
  process.exitCode = await simulateStudy(args[0], args.slice(1), printIssues);
} else if (command === "import" && args[0]) {
  process.exitCode = await importStudy(args[0]);
} else if (command === "add-pack" && args[0]) {
  process.exitCode = await addPack(args[0], args[1], args[2]);
} else if (command === "launch" && args[0]) {
  process.exitCode = await changeLaunch(
    "launch",
    args[0],
    args[1] === undefined ? undefined : Number(args[1]),
  );
} else if (command === "stop" && args[0]) {
  process.exitCode = await changeLaunch("stop", args[0]);
} else if (command === "export" && args[0] && args[1]) {
  process.exitCode = await exportData(args[0], args[1], args.slice(2));
} else if (command === "bundle" && args[0] && args[1]) {
  process.exitCode = await bundle(
    args[0],
    args[1],
    args[2] === undefined ? undefined : Number(args[2]),
  );
} else if (command === "withdraw" && args[0] && args[1] && args[2]) {
  process.exitCode = await withdraw(args[0], args[1], args[2], args[3] ?? "withdrawal");
} else if (command === "convert" && args[0] && args[1] && args[2]) {
  convertLegacyStudy(args[0], args[1], args[2]);
  console.log(`Converted to ${args[1]}. Next: review study.yaml, then run pnpm study validate.`);
} else {
  console.error(USAGE);
  process.exitCode = 1;
}
