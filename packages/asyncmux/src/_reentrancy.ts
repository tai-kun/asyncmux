import { createAsyncContextStorage } from "./_async-context.js";
import type { IAsyncContextStorage } from "./_async-context.js";
import { logger, isLogDebugEnabled } from "./_logging.js";
import type Asyncmux from "./asyncmux.js";
import { ReentrantLockError } from "./errors.js";

export type LockType = "R" | "W";

export interface IReentrancyHandle {
  markHeld(): void;
  unmarkHeld(): void;
}

interface IReentrancyGuard {
  enter(instance: Asyncmux, type: LockType, key: string | null): IReentrancyHandle;
}

type HeldEntry = {
  readonly key: string | null;
  readonly type: LockType;
  readonly token: symbol;
};

type ReentrancyStore = {
  readonly held: Map<Asyncmux, Set<HeldEntry>>;

  token: symbol;
  closing: boolean;
};

function conflicts(
  aType: LockType,
  aKey: string | null,
  bType: LockType,
  bKey: string | null,
): boolean {
  if ((aType === "W" && aKey === null) || (bType === "W" && bKey === null)) {
    return true;
  }

  if ((aType === "R" && aKey === null) || (bType === "R" && bKey === null)) {
    return aType === "W" || bType === "W";
  }

  return aKey === bKey && (aType === "W" || bType === "W");
}

function getOrCreateReentrancyStore(
  storage: IAsyncContextStorage<ReentrancyStore>,
): ReentrancyStore {
  let store = storage.getStore();
  if (!store) {
    store = {
      held: new Map(),
      token: Symbol(),
      closing: false,
    };
    storage.enterWith(store);
  }

  return store;
}

function closeReentrancyFrame(store: ReentrancyStore): void {
  if (store.closing) {
    return;
  }

  store.closing = true;
  queueMicrotask(() => {
    store.token = Symbol();
    store.closing = false;
  });
}

function hasConflictingLock(
  store: ReentrancyStore,
  instance: Asyncmux,
  type: LockType,
  key: string | null,
): boolean {
  const held = store.held.get(instance);
  if (!held) {
    return false;
  }

  for (const entry of held) {
    if (entry.token !== store.token && conflicts(type, key, entry.type, entry.key)) {
      return true;
    }
  }

  return false;
}

export function createReentrancyGuard(): IReentrancyGuard | null {
  const storage = createAsyncContextStorage<ReentrancyStore>();
  if (!storage) {
    return null;
  }

  return {
    enter(instance: Asyncmux, type: LockType, key: string | null): IReentrancyHandle {
      const store = getOrCreateReentrancyStore(storage);

      if (hasConflictingLock(store, instance, type, key)) {
        if (isLogDebugEnabled()) {
          logger.debug("Reentrant lock request detected: type={type}, key={key}", {
            key,
            type,
          });
        }

        throw new ReentrantLockError();
      }

      closeReentrancyFrame(store);

      const entry: HeldEntry = {
        key,
        type,
        token: store.token,
      };

      return {
        markHeld(): void {
          let held = store.held.get(instance);
          if (!held) {
            held = new Set();
            store.held.set(instance, held);
          }

          held.add(entry);
        },
        unmarkHeld(): void {
          const held = store.held.get(instance);
          if (!held) {
            return;
          }

          held.delete(entry);
          if (held.size === 0) {
            store.held.delete(instance);
          }
        },
      };
    },
  };
}
