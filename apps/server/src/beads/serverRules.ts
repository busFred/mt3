/**
 * Who may write to a database, in a table of Dolt that holds for every login, the main one too. Agents go
 * on reading. The rules stay when the server starts again.
 */
import { named, quoted } from "./Dolt.ts";

/** As its patterns have a name, which Dolt notes in small letters. */
const pattern = (database: string) => quoted(database.toLowerCase().replace(/[\\%_]/g, "\\$&"));
const rulesOf = (database: string) => `${named(database)}.dolt_branch_control`;

export const onlyRead = (database: string) =>
  `INSERT IGNORE INTO ${rulesOf(database)} VALUES (${pattern(database)}, '%', '%', '%', 'read')`;
/** Dolt copies a database only for a login that may write to it. */
export const letMainCopy = (database: string, user: string) =>
  `INSERT IGNORE INTO ${rulesOf(database)} VALUES (${pattern(database)}, '%', ${quoted(user)}, '%', 'write')`;
const without = (database: string, user: string, permissions: string) =>
  `DELETE FROM ${rulesOf(database)} WHERE \`database\` = ${pattern(database)} AND branch = '%' AND user = ${quoted(user)} AND host = '%' AND permissions = '${permissions}'`;
/** Only the very rows from above: the others are of whoever runs the server. */
export const everybodyWrites = (database: string) => without(database, "%", "read");
export const mainCopied = (database: string, user: string) => without(database, user, "write");
