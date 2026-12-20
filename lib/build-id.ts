import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * The ID of the build this process is serving, read from the build output's BUILD_ID file.
 *
 * A new build only goes live through a restart (`pm2 restart calix`), so the value is read once per
 * process and kept. It is null in development (`next dev` writes no BUILD_ID), which turns the
 * "new version" banner off there. The story preview build lives in .next-preview (next.config.ts).
 */
let cached: Promise<string | null> | undefined;

export function currentBuildId(): Promise<string | null> {
  cached ??= readBuildId();
  return cached;
}

async function readBuildId(): Promise<string | null> {
  if (process.env.NODE_ENV !== "production") return null;
  const distDir = process.env.STORY_PREVIEW === "true" ? ".next-preview" : ".next";
  try {
    const id = (await readFile(join(process.cwd(), distDir, "BUILD_ID"), "utf8")).trim();
    return id || null;
  } catch {
    return null;
  }
}
