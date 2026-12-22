import { mkdir, mkdtemp, readFile, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  cleanupOutbox,
  OUTBOX_RETENTION_MS,
  prepareClosingText,
  prepareOutbox,
  secureAttachment,
  settlementAttachmentPath,
} from "../src/outbox.js";

describe("Messages attachment outbox", () => {
  it("使用受限目录与文件权限", async () => {
    const directory = await mkdtemp(join(tmpdir(), "messages-outbox-test-"));
    try {
      const outbox = await prepareOutbox(directory);
      const path = settlementAttachmentPath(outbox, "00000000-0000-4000-8000-000000000001");
      await writeFile(path, "jpg");
      await secureAttachment(path);
      expect((await stat(outbox)).mode & 0o777).toBe(0o700);
      expect((await stat(path)).mode & 0o777).toBe(0o600);
      expect(await readFile(path, "utf8")).toBe("jpg");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("清理超过 30 分钟的历史日结 PNG", async () => {
    const directory = await mkdtemp(join(tmpdir(), "messages-outbox-cleanup-test-"));
    try {
      const outbox = await prepareOutbox(directory);
      const oldPath = join(outbox, "00000000-0000-4000-8000-000000000002.png");
      const freshPath = join(outbox, "00000000-0000-4000-8000-000000000003.png");
      const unrelated = join(outbox, "keep.txt");
      await Promise.all([
        writeFile(oldPath, "old"),
        writeFile(freshPath, "fresh"),
        writeFile(unrelated, "keep"),
      ]);
      const now = Date.now();
      await utimes(
        oldPath,
        new Date(now - OUTBOX_RETENTION_MS - 1_000),
        new Date(now - OUTBOX_RETENTION_MS - 1_000),
      );
      expect(await cleanupOutbox(outbox, now)).toBe(1);
      await expect(stat(oldPath)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(stat(freshPath)).resolves.toBeDefined();
      await expect(stat(unrelated)).resolves.toBeDefined();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("拒绝把非任务 ID 拼接进 outbox 路径", async () => {
    const directory = await mkdtemp(join(tmpdir(), "messages-outbox-path-test-"));
    try {
      await mkdir(join(directory, "outbox"));
      expect(() => settlementAttachmentPath(join(directory, "outbox"), "../secret")).toThrow(
        "invalid settlement delivery job id",
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("为结算长图使用固定路径", () => {
    const outbox = "/agent/outbox";
    const jobId = "00000000-0000-4000-8000-000000000004";
    expect(settlementAttachmentPath(outbox, jobId)).toBe(join(outbox, `${jobId}-details.jpg`));
  });

  it("only reuses identical private task text and rejects invalid links or symbolic files", async () => {
    const directory = await mkdtemp(join(tmpdir(), "messages-text-outbox-"));
    try {
      const outbox = await prepareOutbox(directory);
      const jobId = "00000000-0000-4000-8000-000000000001";
      const body = "Details: https://demo.invalid/share/daily-snapshot#" + "a".repeat(43);
      const path = join(outbox, jobId + "-closing.txt");
      await expect(prepareClosingText(outbox, jobId, "https://demo.invalid")).rejects.toThrow(
        "Invalid closing message text",
      );
      await prepareClosingText(outbox, jobId, body);
      expect((await stat(path)).mode & 0o777).toBe(0o600);
      expect(await readFile(path, "utf8")).toBe(body);
      await expect(prepareClosingText(outbox, jobId, body)).resolves.toBeUndefined();
      await expect(prepareClosingText(outbox, jobId, "Another " + body)).rejects.toThrow(
        "different closing message",
      );
      await rm(path);
      const other = join(outbox, "other.txt");
      await writeFile(other, body, { mode: 0o600 });
      await symlink(other, path);
      await expect(prepareClosingText(outbox, jobId, body)).rejects.toThrow(
        "different closing message",
      );
      expect(await readFile(other, "utf8")).toBe(body);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
