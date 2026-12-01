import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { RuntimeController } from "../src/runtime/state-machine.js";
import { getRuntimeStatePath } from "../src/runtime/state-store.js";
import { writeJsonAtomicSync } from "../src/shared/atomic-fs.js";
import { isHarnessError } from "../src/shared/errors.js";
import {
  acquireWorkspaceLock,
  getLockPath,
  inspectWorkspaceLock,
  releaseWorkspaceLock
} from "../src/shared/workspace-lock.js";
import { cleanupFixture, createFixtureRepo } from "./fixture-helper.js";

describe("WorkspaceLock and AtomicPersistence", () => {
  it("blocks concurrent acquisition while a live lock is held and checks ownership on release", () => {
    const dir = createFixtureRepo("harness-lock-");
    try {
      const live = acquireWorkspaceLock(dir, { featureId: "feat-a", ttlMs: 60_000 });
      assert.equal(live.recoveredStale, false);
      assert.throws(
        () => acquireWorkspaceLock(dir, { featureId: "feat-a" }),
        (err) => isHarnessError(err) && err.code === "ERR_LOCK_HELD"
      );
      assert.throws(
        () => releaseWorkspaceLock(dir, "lock-wrong-id"),
        (err) => isHarnessError(err) && err.code === "ERR_LOCK_NOT_OWNED"
      );
      releaseWorkspaceLock(dir, live.lock.lockId);
      assert.equal(inspectWorkspaceLock(dir).present, false);
    } finally {
      cleanupFixture(dir);
    }
  });

  it("recovers stale locks for dead PID and expired TTL and keeps status/verify clock consistent", () => {
    const dir = createFixtureRepo("harness-stale-");
    try {
      const lockPath = getLockPath(dir);
      fs.mkdirSync(path.dirname(lockPath), { recursive: true });
      const baseTime = 1_700_000_000_000;
      const deadLock = {
        schemaVersion: "2.0.0",
        lockId: "lock-dead",
        pid: 999999,
        hostname: os.hostname(),
        runId: "run-dead",
        featureId: "feat-a",
        acquiredAt: new Date(baseTime).toISOString(),
        heartbeatAt: new Date(baseTime).toISOString(),
        ttlMs: 60_000
      };
      fs.writeFileSync(lockPath, JSON.stringify(deadLock), "utf8");

      const futureNow = () => baseTime + 120_000;
      const ctrlFuture = new RuntimeController(dir, { now: futureNow, lockOptions: { pidChecker: () => true } });
      const snap = ctrlFuture.status();
      assert.equal(snap.lock.stale, true);
      assert.equal(snap.lock.reason, "ttl_expired");
      assert.equal(snap.verification.valid, false);

      const ctrlDead = new RuntimeController(dir, { now: () => baseTime + 1_000, lockOptions: { pidChecker: () => false } });
      const resumed = ctrlDead.resume();
      assert.equal(resumed.recoveredStaleLock, true);
      assert.equal(inspectWorkspaceLock(dir).present, false);
    } finally {
      cleanupFixture(dir);
    }
  });

  it("does not steal freshly-created 0-byte locks within grace window, but recovers old corrupt locks", () => {
    const dir = createFixtureRepo("harness-corrupt-");
    try {
      const lockPath = getLockPath(dir);
      fs.mkdirSync(path.dirname(lockPath), { recursive: true });
      fs.writeFileSync(lockPath, "", "utf8");
      const mtime = fs.statSync(lockPath).mtimeMs;

      // Within grace window -> treated as initializing (not stale), acquisition refused
      const freshInspect = inspectWorkspaceLock(dir, { now: () => mtime + 200, corruptGraceMs: 2_000 });
      assert.equal(freshInspect.stale, false);
      assert.equal(freshInspect.reason, "initializing");
      assert.throws(
        () => acquireWorkspaceLock(dir, { now: () => mtime + 200, corruptGraceMs: 2_000 }),
        (err) => isHarnessError(err) && err.code === "ERR_LOCK_HELD"
      );

      // Past grace window -> classified corrupt & stale, safely recovered
      const oldInspect = inspectWorkspaceLock(dir, { now: () => mtime + 5_000, corruptGraceMs: 2_000 });
      assert.equal(oldInspect.stale, true);
      assert.equal(oldInspect.corrupt, true);
      const recovered = acquireWorkspaceLock(dir, { now: () => mtime + 5_000, corruptGraceMs: 2_000 });
      assert.equal(recovered.recoveredStale, true);
      assert.equal(recovered.staleReason, "corrupt_lock_json");
      releaseWorkspaceLock(dir, recovered.lock.lockId);
    } finally {
      cleanupFixture(dir);
    }
  });

  it("writes JSON atomically and cleans temp files if atomic rename fails", () => {
    const dir = createFixtureRepo("harness-atomic-");
    try {
      const target = getRuntimeStatePath(dir);
      writeJsonAtomicSync(target, { version: 1 });
      writeJsonAtomicSync(target, { version: 2 });
      assert.equal((JSON.parse(fs.readFileSync(target, "utf8")) as { version: number }).version, 2);

      // Simulate rename failure by targeting an existing directory
      const dirTarget = path.join(dir, ".harness", "blocked-dir");
      fs.mkdirSync(dirTarget, { recursive: true });
      assert.throws(
        () => writeJsonAtomicSync(dirTarget, { broken: true }),
        (err) => isHarnessError(err) && err.code === "ERR_IO_ATOMIC_WRITE"
      );
      const entries = fs.readdirSync(path.dirname(target));
      assert.equal(entries.some((e) => e.startsWith(".tmp-")), false);
      assert.equal((JSON.parse(fs.readFileSync(target, "utf8")) as { version: number }).version, 2);
    } finally {
      cleanupFixture(dir);
    }
  });
});
