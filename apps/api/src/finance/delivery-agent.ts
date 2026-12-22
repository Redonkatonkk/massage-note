import { UnauthorizedException } from "@nestjs/common";
import type { Prisma } from "@massage-note/database";
import {
  deliveryAgentToken,
  hashDeliveryAgentToken,
  matchesDeliveryAgentHash,
} from "./delivery-agent-token.js";
export { hashDeliveryAgentToken } from "./delivery-agent-token.js";

/** Shared authentication for daily-closing and range-settlement deliveries. */
export async function authenticateDeliveryAgent(
  client: Pick<Prisma.TransactionClient, "closingDeliveryAgent">,
  authorization: string | undefined,
) {
  const credential = deliveryAgentToken(authorization);
  if (!credential) {
    throw new UnauthorizedException({
      code: "DELIVERY_AGENT_TOKEN_REQUIRED",
      messageZh: "发送代理凭证无效",
    });
  }

  const agent = await client.closingDeliveryAgent.findUnique({
    where: { tokenPrefix: credential.prefix },
    include: { store: { select: { status: true, deletedAt: true } } },
  });
  const presentedHash = hashDeliveryAgentToken(credential.token);
  if (
    !agent ||
    agent.revokedAt ||
    agent.store.status !== "ACTIVE" ||
    agent.store.deletedAt ||
    !matchesDeliveryAgentHash(agent.tokenHash, presentedHash)
  ) {
    throw new UnauthorizedException({
      code: "DELIVERY_AGENT_TOKEN_INVALID",
      messageZh: "发送代理凭证无效或已撤销",
    });
  }
  return agent;
}
