import {
  FAILURE_COOLDOWN_MS,
  waitForDeliveryCooldown,
  withDeliveryCooldown,
} from "./delivery-cooldown.js";
import { loadJournal, saveJournal, type Journal } from "./journal.js";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { messagesServices } from "./messages.js";
import {
  cleanupOutbox,
  prepareClosingText,
  prepareOutbox,
  secureAttachment,
  settlementAttachmentPath,
} from "./outbox.js";
import {
  renderEmployeeSummaryImage,
  type EmployeeSummarySnapshot,
} from "./employee-summary-render.js";
import {
  messagesDeliveryState,
  messagesStagerReady,
  messagesTextDeliveryState,
  stageMessagesAttachment,
} from "./stager.js";
import { agentErrorMessage } from "./errors.js";
import { MessagesDeliveryFailed } from "./delivery-monitor.js";
import { submitAndConfirmMessages } from "./submission.js";
import { syncDeliveryReceipts } from "./receipt-sync.js";

const { version } = JSON.parse(
  await readFile(new URL("../package.json", import.meta.url), "utf8"),
) as { version: string };

const apiUrl = process.env.MASSAGE_NOTE_API_URL?.replace(/\/$/, "");
const agentToken = process.env.MASSAGE_NOTE_AGENT_TOKEN;
const dataDir =
  process.env.MASSAGE_NOTE_AGENT_DATA_DIR ??
  join(homedir(), "Library", "Application Support", "Massage Note Messages Agent");
if (!apiUrl || !agentToken)
  throw new Error("MASSAGE_NOTE_API_URL and MASSAGE_NOTE_AGENT_TOKEN are required");

interface DeliveryJob {
  id: string;
  leaseToken: string;
  phoneE164: string;
  dispatchStarted?: boolean;
}
interface Job extends DeliveryJob {
  deliveryMode?: "TEXT" | "IMAGE";
}
type PreparedText = { authorized: true; text: string } | { authorized: false };
interface EmployeeSummaryJob extends DeliveryJob {
  documentType: "EMPLOYEE_SUMMARY";
  locale: "zh_CN" | "en_US";
  detailSent: boolean;
  sendRound?: number;
  snapshot: EmployeeSummarySnapshot;
}
type SettlementJob = EmployeeSummaryJob;
type TextQueue = "closing-delivery-agent" | "dispatch-sms-agent";
type DeliveryQueue = TextQueue | "employee-settlement-delivery-agent";
const journalPath = join(dataDir, "journal.json");
const outboxDir = await prepareOutbox(dataDir);
await cleanupOutbox(outboxDir);
let messagesReady = false;
let lastReportedReady: boolean | undefined;

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${apiUrl}${path}`, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(30_000),
    headers: {
      Authorization: `Bearer ${agentToken}`,
      "Content-Type": "application/json",
      ...init.headers,
    },
  });
  const payload = await response.json().catch(() => null);
  // Older APIs can continue serving the original queues during the upgrade.
  if (response.status === 404 && path === "/dispatch-sms-agent/jobs/claim") return null as T;
  if (response.status === 404 && path === "/dispatch-sms-agent/jobs/receipts") return [] as T;
  if (!response.ok)
    throw new Error(
      `${response.status} ${(payload as { messageZh?: string } | null)?.messageZh ?? response.statusText}`,
    );
  return payload as T;
}

async function authorizeDispatch(prefix: DeliveryQueue, job: DeliveryJob) {
  const result = await request<{ authorized: boolean; dispatchRecorded?: boolean }>(
    `/${prefix}/jobs/${job.id}/authorize`,
    {
      method: "POST",
      body: JSON.stringify({ leaseToken: job.leaseToken, startDispatch: true }),
    },
  );
  if (!result.authorized) return false;
  if (!result.dispatchRecorded)
    throw new Error("Messages server has not enabled dispatch checkpoints");
  return true;
}

// Heartbeats share the stager's diagnose result file, so they run one at a time: the timer and the error path in the
// main loop would otherwise delete each other's result and report Messages as not ready.
let heartbeatChain: Promise<void> = Promise.resolve();
function heartbeat(lastError: string | null = null) {
  const run = heartbeatChain.then(() => heartbeatOnce(lastError));
  heartbeatChain = run.catch(() => undefined);
  return run;
}

async function heartbeatOnce(lastError: string | null) {
  let services: string[] = [];
  let stagerReady = false;
  let diagnosticError = lastError;
  try {
    services = await messagesServices();
    await messagesStagerReady();
    stagerReady = true;
  } catch (error) {
    diagnosticError = agentErrorMessage(error);
  }
  messagesReady = stagerReady && services.some((item) => ["iMessage", "RCS", "SMS"].includes(item));
  try {
    await request("/closing-delivery-agent/heartbeat", {
      method: "POST",
      body: JSON.stringify({
        messagesAvailable: messagesReady,
        dispatchSmsSupported: true,
        serviceTypes: services.filter((item): item is "iMessage" | "RCS" | "SMS" =>
          ["iMessage", "RCS", "SMS"].includes(item),
        ),
        version,
        lastError: diagnosticError === null ? null : agentErrorMessage(diagnosticError),
      }),
    });
    if (messagesReady !== lastReportedReady) {
      process.stdout.write(
        `Messages agent ${version}: heartbeat accepted, Messages ${messagesReady ? "ready" : "not ready"}, closing protocol text-v1\n`,
      );
      lastReportedReady = messagesReady;
    }
  } catch (error) {
    process.stderr.write(`heartbeat: ${agentErrorMessage(error)}\n`);
  }
}

if (process.argv.includes("--diagnose")) {
  const services = await messagesServices();
  const supported = services.filter((item) => ["iMessage", "RCS", "SMS"].includes(item));
  if (supported.length === 0) {
    throw new Error(
      "信息 App 没有可用的 iMessage、RCS 或 SMS 服务，请先登录信息，并检查 iPhone 短信转发",
    );
  }
  await messagesStagerReady();
  process.stdout.write(
    `Messages background automation, text receipts and attachment staging ready: ${supported.join(" / ")}\n`,
  );
  process.exit(0);
}

async function processTextJob(prefix: TextQueue, job: Job, journal: Journal) {
  const dispatch = prefix === "dispatch-sms-agent";
  // A job this Mac already sent that the server hands out again (for example after a database restore) is completed
  // again rather than skipped, so its lease does not expire and get reclaimed forever.
  if (journal.completed.includes(job.id) || journal.accepted.includes(job.id)) {
    await request(`/${prefix}/jobs/${job.id}/complete`, {
      method: "POST",
      body: JSON.stringify({
        leaseToken: job.leaseToken,
        receipt: journal.submitted?.[job.id]?.observation,
      }),
    });
    if (!journal.completed.includes(job.id)) {
      journal.completed.push(job.id);
      await saveJournal(journalPath, journal);
    }
    return;
  }
  const pending = journal.submitted?.[job.id];
  if (!pending && (job.dispatchStarted || journal.started?.includes(job.id))) {
    await reportJobFailure(prefix, job, new Error("上次已开始发送，送达待核对。"), true, journal);
    return;
  }
  let sendStarted = Boolean(pending);
  const lease = { method: "POST", body: JSON.stringify({ leaseToken: job.leaseToken }) };
  try {
    if (pending && !dispatch) {
      const authorized = await request<{ authorized: boolean }>(
        `/${prefix}/jobs/${job.id}/authorize`,
        lease,
      );
      if (!authorized.authorized) return;
    } else if (!pending) {
      if (!dispatch && job.deliveryMode !== "TEXT")
        throw new Error("Server has not enabled the closing text-v1 protocol");
      const prepared = await request<PreparedText>(`/${prefix}/jobs/${job.id}/prepare-text`, lease);
      if (!prepared.authorized) return;
      if (dispatch) {
        await prepareClosingText(outboxDir, job.id, prepared.text, "dispatch");
        const baseline = await messagesTextDeliveryState(
          job.phoneE164,
          job.id,
          undefined,
          "dispatch",
        );
        (journal.dispatchBaselines ??= {})[job.id] = baseline.messageGuid;
        await saveJournal(journalPath, journal);
      } else {
        await prepareClosingText(outboxDir, job.id, prepared.text);
      }
      if (!(await authorizeDispatch(prefix, job))) return;
    }
    sendStarted = true;
    await submitAndConfirmMessages(
      job.id,
      job.phoneE164,
      pending?.attachmentPath ?? null,
      dispatch ? "DISPATCH_TEXT" : pending?.attachmentPath ? "IMAGE" : "TEXT",
      journal,
      () => saveJournal(journalPath, journal),
    );
    await request(`/${prefix}/jobs/${job.id}/complete`, {
      method: "POST",
      body: JSON.stringify({
        leaseToken: job.leaseToken,
        receipt: journal.submitted?.[job.id]?.observation,
      }),
    });
    journal.completed.push(job.id);
    await saveJournal(journalPath, journal);
  } catch (error) {
    await reportJobFailure(prefix, job, error, sendStarted, journal);
    throw error;
  }
}

async function completeSettlementJob(job: SettlementJob, journal: Journal) {
  if (!job.detailSent) {
    // Both historical checkpoints refer to the same long image.
    await request(`/employee-settlement-delivery-agent/jobs/${job.id}/checkpoint`, {
      method: "POST",
      body: JSON.stringify({ leaseToken: job.leaseToken, attachment: "SUMMARY" }),
    });
    await request(`/employee-settlement-delivery-agent/jobs/${job.id}/checkpoint`, {
      method: "POST",
      body: JSON.stringify({ leaseToken: job.leaseToken, attachment: "DETAIL" }),
    });
  }
  await request(`/employee-settlement-delivery-agent/jobs/${job.id}/complete`, {
    method: "POST",
    body: JSON.stringify({
      leaseToken: job.leaseToken,
      receipt: journal.submitted?.[job.id]?.observation,
    }),
  });
  journal.completed.push(job.id);
  await saveJournal(journalPath, journal);
}

async function processSettlementJob(job: SettlementJob, journal: Journal) {
  const sendRound = job.sendRound ?? 0;
  if (sendRound > 0 && journal.resends?.[job.id]?.round !== sendRound) {
    // Only an explicit server-side resend starts a fresh round.
    journal.completed = journal.completed.filter((id) => id !== job.id);
    journal.accepted = journal.accepted.filter((id) => id !== job.id);
    journal.started = (journal.started ?? []).filter((id) => id !== job.id);
    if (journal.submitted) delete journal.submitted[job.id];
    (journal.resends ??= {})[job.id] = { round: sendRound };
    await saveJournal(journalPath, journal);
  }
  if (job.detailSent || journal.accepted.includes(job.id)) {
    await completeSettlementJob(job, journal);
    return;
  }
  const pending = journal.submitted?.[job.id];
  if (!pending && (job.dispatchStarted || journal.started?.includes(job.id))) {
    await reportJobFailure(
      "employee-settlement-delivery-agent",
      job,
      new Error("上次已开始发送，送达待核对。"),
      true,
      journal,
    );
    return;
  }
  let workDir: string | null = null;
  const detailsImagePath = settlementAttachmentPath(outboxDir, job.id);
  let sendStarted = Boolean(pending);
  try {
    let staged = pending?.attachmentPath;
    if (!pending) {
      workDir = await mkdtemp(join(tmpdir(), "massage-note-settlement-"));
      await renderEmployeeSummaryImage(job.snapshot, job.locale, workDir, detailsImagePath);
      await secureAttachment(detailsImagePath);
      staged = await stageMessagesAttachment(
        detailsImagePath,
        job.id,
        "settlement-details.jpg",
        true,
      );
      const resend = journal.resends?.[job.id];
      if (resend) {
        resend.previousMessageGuid = (
          await messagesDeliveryState(job.phoneE164, staged)
        ).messageGuid;
        await saveJournal(journalPath, journal);
      }
      if (!(await authorizeDispatch("employee-settlement-delivery-agent", job))) return;
    }
    if (!staged) throw new Error("Messages task attachment is missing");
    sendStarted = true;
    const state = await submitAndConfirmMessages(
      job.id,
      job.phoneE164,
      staged,
      "CONVERSATION_IMAGE",
      journal,
      () => saveJournal(journalPath, journal),
    );
    process.stdout.write(
      `settlement ${job.id} ${job.documentType.toLowerCase()} image ${state.state.toLowerCase()}\n`,
    );
    await completeSettlementJob(job, journal);
  } catch (error) {
    await reportJobFailure("employee-settlement-delivery-agent", job, error, sendStarted, journal);
    throw error;
  } finally {
    if (workDir) await rm(workDir, { recursive: true, force: true });
  }
}

async function reportJobFailure(
  prefix: DeliveryQueue,
  job: DeliveryJob,
  error: unknown,
  sendStarted: boolean,
  journal: Journal,
) {
  // A lost completion response must leave an accepted send available for writeback.
  if (journal.accepted.includes(job.id)) return;
  const receipt = error instanceof MessagesDeliveryFailed ? error.receipt : undefined;
  if (receipt) {
    journal.nextClaimAt = new Date(Date.now() + FAILURE_COOLDOWN_MS).toISOString();
    await saveJournal(journalPath, journal);
  }
  const ambiguousCode =
    prefix === "employee-settlement-delivery-agent"
      ? "DETAIL_RESULT_AMBIGUOUS"
      : "MESSAGES_RESULT_AMBIGUOUS";
  await request(`/${prefix}/jobs/${job.id}/fail`, {
    method: "POST",
    body: JSON.stringify({
      leaseToken: job.leaseToken,
      code: receipt ? "MESSAGES_DELIVERY_FAILED" : sendStarted ? ambiguousCode : "PRE_SEND_FAILURE",
      message: agentErrorMessage(error),
      retryable: !sendStarted,
      receipt,
    }),
  }).catch((reportError) =>
    process.stderr.write(`failure report: ${agentErrorMessage(reportError)}\n`),
  );
}

let stopped = false;
process.on("SIGTERM", () => {
  stopped = true;
});
process.on("SIGINT", () => {
  stopped = true;
});

const journal = await loadJournal(journalPath);
await heartbeat();
let receiptsRunning = false;
async function syncReceipts() {
  if (!messagesReady || receiptsRunning) return;
  receiptsRunning = true;
  try {
    await syncDeliveryReceipts(request, journal, true);
  } catch (error) {
    process.stderr.write(`receipt sync: ${agentErrorMessage(error)}\n`);
  } finally {
    receiptsRunning = false;
  }
}
let heartbeatRunning = false;
const heartbeatTimer = setInterval(() => {
  if (heartbeatRunning) return;
  heartbeatRunning = true;
  void heartbeat().finally(() => {
    heartbeatRunning = false;
  });
}, 60_000);
heartbeatTimer.unref();
const receiptTimer = setInterval(() => {
  void syncReceipts();
}, 60_000);
receiptTimer.unref();
void syncReceipts();
const persistCooldown = async (until: string) => {
  journal.nextClaimAt = until;
  await saveJournal(journalPath, journal);
};
try {
  while (!stopped) {
    let handledJob = false;
    try {
      if (!messagesReady) {
        await new Promise((resolve) => setTimeout(resolve, 10_000));
        continue;
      }
      await waitForDeliveryCooldown(journal.nextClaimAt);
      if (stopped) break;
      const dispatchJob = await request<Job | null>("/dispatch-sms-agent/jobs/claim", {
        method: "POST",
      }).catch((error) => {
        process.stderr.write(`dispatch SMS claim: ${agentErrorMessage(error)}\n`);
        return null;
      });
      if (dispatchJob) {
        handledJob = true;
        await withDeliveryCooldown(
          () => processTextJob("dispatch-sms-agent", dispatchJob, journal),
          persistCooldown,
        );
      } else {
        const settlementJob = await request<SettlementJob | null>(
          "/employee-settlement-delivery-agent/jobs/claim",
          { method: "POST" },
        );
        if (settlementJob) {
          handledJob = true;
          await withDeliveryCooldown(
            () => processSettlementJob(settlementJob, journal),
            persistCooldown,
          );
        } else {
          const job = await request<Job | null>("/closing-delivery-agent/jobs/claim", {
            method: "POST",
            headers: { "X-Closing-Delivery-Protocol": "text-v1" },
          });
          if (job) {
            handledJob = true;
            await withDeliveryCooldown(
              () => processTextJob("closing-delivery-agent", job, journal),
              persistCooldown,
            );
          }
        }
      }
      await cleanupOutbox(outboxDir);
    } catch (error) {
      const message = agentErrorMessage(error);
      process.stderr.write(`${new Date().toISOString()} ${message}\n`);
      await heartbeat(message);
    }
    if (!handledJob) await new Promise((resolve) => setTimeout(resolve, 10_000));
  }
} finally {
  clearInterval(heartbeatTimer);
  clearInterval(receiptTimer);
}
