import { getLogger } from "@logtape/logtape";
import type { Logger } from "@logtape/logtape";

const log: Logger = getLogger("asyncmux");

export function isLogDebugEnabled(): boolean {
  return log.isEnabledFor("debug");
}

export default log;
