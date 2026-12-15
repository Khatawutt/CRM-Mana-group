// PGlite stores the whole database in a folder that only ONE process may use at a time.
// Two processes (e.g. `npm run dev` + `npm run db:reset`, or build workers) corrupt it
// ("cache lookup failed for constraint ..."). This lock file makes that impossible.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const lockPath = (dataDir: string) => `${dataDir.replace(/[\\/]+$/, "")}.lock`;

function isAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** PID of another live process holding the database, or null. */
export function lockOwner(dataDir: string): number | null {
  const p = lockPath(dataDir);
  if (!existsSync(p)) return null;
  const pid = Number(readFileSync(p, "utf8").trim());
  if (!pid || pid === process.pid || !isAlive(pid)) return null;
  return pid;
}

export function acquireLock(dataDir: string) {
  const owner = lockOwner(dataDir);
  if (owner)
    throw new Error(
      `ฐานข้อมูล ${dataDir} ถูกเปิดอยู่โดยโปรแกรมอื่น (PID ${owner}). ` +
        `ปิดหน้าต่าง npm run dev เดิมก่อน หรือรัน: taskkill /PID ${owner} /F`,
    );
  mkdirSync(dirname(lockPath(dataDir)), { recursive: true });
  writeFileSync(lockPath(dataDir), String(process.pid));
  const release = () => {
    try {
      if (readFileSync(lockPath(dataDir), "utf8").trim() === String(process.pid)) rmSync(lockPath(dataDir));
    } catch {}
  };
  process.once("exit", release);
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    process.once(sig, () => {
      release();
      // Let Next.js run its own shutdown if it listens; otherwise exit like Node normally would.
      if (process.listenerCount(sig) === 0) process.exit(0);
    });
}
