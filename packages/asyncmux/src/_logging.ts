import type { Logger } from "@logtape/logtape";
import { getLogger } from "@logtape/logtape";

export const logger: Logger = getLogger("asyncmux");

export function isLogDebugEnabled(): boolean {
  return logger.isEnabledFor("debug");
}
