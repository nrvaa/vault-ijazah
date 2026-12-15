import "server-only";
import { timingSafeEqual } from "node:crypto";

export function isRelayerAuthorized(request: Request): boolean {
  const expected = process.env.RELAYER_SERVICE_TOKEN;
  const authorization = request.headers.get("authorization");
  if (!expected || expected.length < 32 || !authorization?.startsWith("Bearer ")) return false;

  const provided = Buffer.from(authorization.slice("Bearer ".length));
  const secret = Buffer.from(expected);
  return provided.length === secret.length && timingSafeEqual(provided, secret);
}
