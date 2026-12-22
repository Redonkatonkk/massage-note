import { ConflictException, Injectable } from "@nestjs/common";
import { Prisma } from "@massage-note/database";
import { PrismaService } from "../database/prisma.service.js";
import { toJsonSafe } from "./json-safe.interceptor.js";
import { idempotencyRequestHash } from "./idempotency-hash.js";
export { idempotencyRequestHash } from "./idempotency-hash.js";

interface IdempotencyOptions {
  storeId: string;
  userId: string;
  key: string;
  route: string;
  payload: unknown;
  responseCode: number;
  isolationLevel?: Prisma.TransactionIsolationLevel;
}

@Injectable()
export class IdempotencyService {
  constructor(private readonly prisma: PrismaService) {}

  async execute<T>(
    options: IdempotencyOptions,
    operation: (transaction: Prisma.TransactionClient) => Promise<T>,
    parentTransaction?: Prisma.TransactionClient,
  ): Promise<T> {
    const requestHash = idempotencyRequestHash(options.payload);
    try {
      const execute = async (transaction: Prisma.TransactionClient) => {
        const existing = await transaction.idempotencyRequest.findUnique({
          where: {
            storeId_userId_key_route: {
              storeId: options.storeId,
              userId: options.userId,
              key: options.key,
              route: options.route,
            },
          },
        });
        if (existing) return this.resolveExisting<T>(existing, requestHash);

        const request = await transaction.idempotencyRequest.create({
          data: {
            storeId: options.storeId,
            userId: options.userId,
            key: options.key,
            route: options.route,
            requestHash,
            status: "IN_PROGRESS",
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1_000),
          },
        });
        const result = await operation(transaction);
        const responseJson = toJsonSafe(result) as Prisma.InputJsonValue;
        await transaction.idempotencyRequest.update({
          where: { id: request.id },
          data: {
            status: "COMPLETED",
            responseCode: options.responseCode,
            responseJson,
          },
        });
        return result;
      };
      return parentTransaction
        ? await execute(parentTransaction)
        : await this.prisma.$transaction(
            execute,
            options.isolationLevel ? { isolationLevel: options.isolationLevel } : undefined,
          );
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
        throw new ConflictException({
          code: "SETTLEMENT_DATA_CHANGED",
          messageZh: "结算数据已发生变化，请重新生成结算单后核对付款",
        });
      }
      if (
        !parentTransaction &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        const existing = await this.prisma.idempotencyRequest.findUnique({
          where: {
            storeId_userId_key_route: {
              storeId: options.storeId,
              userId: options.userId,
              key: options.key,
              route: options.route,
            },
          },
        });
        if (existing) return this.resolveExisting<T>(existing, requestHash);
      }
      throw error;
    }
  }

  async replayCompleted<T>(
    options: Pick<IdempotencyOptions, "storeId" | "userId" | "key" | "route" | "payload">,
  ): Promise<T | null> {
    const receipt = await this.prisma.idempotencyRequest.findFirst({
      where: {
        storeId: options.storeId,
        userId: options.userId,
        key: options.key,
        route: options.route,
        requestHash: idempotencyRequestHash(options.payload),
        status: "COMPLETED",
        expiresAt: { gt: new Date() },
        responseCode: 200,
      },
      select: { responseJson: true },
    });
    return (receipt?.responseJson ?? null) as T | null;
  }

  private resolveExisting<T>(
    existing: {
      requestHash: string;
      status: string;
      responseJson: Prisma.JsonValue | null;
      expiresAt: Date;
    },
    requestHash: string,
  ): T {
    if (existing.requestHash !== requestHash) {
      throw new ConflictException({
        code: "IDEMPOTENCY_KEY_REUSED",
        messageZh: "同一个幂等编号不能用于不同的请求内容",
      });
    }
    if (existing.expiresAt.getTime() <= Date.now()) {
      throw new ConflictException({
        code: "IDEMPOTENCY_KEY_EXPIRED",
        messageZh: "该幂等编号已过期，请生成新编号后重试",
      });
    }
    if (existing.status === "COMPLETED" && existing.responseJson !== null) {
      return existing.responseJson as T;
    }
    throw new ConflictException({
      code: "IDEMPOTENCY_REQUEST_IN_PROGRESS",
      messageZh: "相同操作正在处理中，请稍后重试",
    });
  }
}
