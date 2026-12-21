---
name: asyncmux
description: "Use when implementing asynchronous Reader-Writer locks and mutual exclusion with asyncmux. Covers Asyncmux keyed and global locks, asyncmux and asyncmux.readonly decorators and functions, AbortSignal cancellation, reentrancy protection, error classes, and deadlock-prevention best practices."
---

# asyncmux

## Overview

`asyncmux` provides asynchronous Reader-Writer locks for mutual exclusion in JavaScript and TypeScript. It is ESM-only (`"type": "module"`), sets `"sideEffects": false`, and works in Node.js `>=22.0.0` and browsers.

It offers two API styles: the `Asyncmux` class for general-purpose global and keyed locks, and `asyncmux` / `asyncmux.readonly` for Stage 3 class method decorators or per-object functional locks.

## Installation

```sh
npm i asyncmux
```

- `i18n-error-base` is installed automatically as a regular dependency.
- `@logtape/logtape` (`^2.0.0`) is required as a peer dependency. Debug logs are emitted under the `"asyncmux"` category.

## Imports

The package root exposes only named exports. Default imports cannot be used.

```ts
import {
  Asyncmux,
  asyncmux,
  DecoratorSupportError,
  ErrorBase,
  LockReleasedError,
  ReentrantLockError,
  setErrorMessage,
} from "asyncmux";
import type {
  AsyncClassMethod,
  AsyncmuxDecorator,
  AsyncmuxInClass,
  AsyncmuxLock,
  AsyncmuxLockOptions,
  AsyncmuxOptions,
  LockTarget,
} from "asyncmux";
```

## Basic Usage

### `Asyncmux` Class (Global and Keyed Locks)

```ts
import { Asyncmux } from "asyncmux";

const mux = new Asyncmux();

async function updateUser(id: string) {
  using _lock = await mux.lock(id);
  // Mutually exclusive with other read/write locks on the same id
}

async function readUser(id: string) {
  using _lock = await mux.rLock(id);
  // Concurrent with other read locks on the same id
}
```

In environments without `using`, release the lock in a `try ... finally` block:

```ts
const lock = await mux.lock({ key: "user:1", signal: AbortSignal.timeout(5000) });
try {
  // Critical section
} finally {
  lock.release();
}
```

### `asyncmux` / `asyncmux.readonly` (Decorators and Functions)

Applied as Stage 3 class method decorators, they automatically acquire and release a Reader-Writer lock scoped to the instance (`this`):

```ts
import { asyncmux } from "asyncmux";

class Store {
  #value = 0;

  @asyncmux.readonly
  async get(): Promise<number> {
    return this.#value;
  }

  @asyncmux
  async increment(): Promise<number> {
    this.#value += 1;
    return this.#value;
  }
}
```

You can also call them as functions with any object as the first argument (lock state is tracked in a `WeakMap`):

```ts
async function update(target: object, signal?: AbortSignal) {
  using _lock = await asyncmux(target, signal);
  // Holding write lock for target
}
```

## API Specification

### `Asyncmux`

- `new Asyncmux(options?: AsyncmuxOptions)`: Setting `options.preventReentrancy` (default `false`) to `true` synchronously throws `ReentrantLockError` when a conflicting lock is requested from the same async context while holding a lock. Detection relies on `AsyncLocalStorage` from `node:async_hooks` and is ignored in runtimes where it is unavailable. Concurrent tasks started within the same synchronous execution frame are not treated as reentrant.
- `mux.lock()` / `mux.lock(key)` / `mux.lock({ key?, signal? })`: Acquires an exclusive write lock. Omitting `key` acquires a global write lock that conflicts with all global and keyed locks.
- `mux.rLock()` / `mux.rLock(key)` / `mux.rLock({ key?, signal? })`: Acquires a shared read lock. Omitting `key` acquires a global read lock that conflicts with global and keyed write locks.
- Queue fairness: Later requests cannot overtake a conflicting queued request. When a global write lock is waiting, all subsequent requests wait behind it.
- `AbortSignal`: If `signal` is already aborted, the call rejects immediately with `signal.reason`. If aborted while queued, the request is removed from the queue, rejected with `signal.reason`, and remaining queued requests are re-evaluated.

### `AsyncmuxLock`

- `released: boolean`: Indicates whether the lock has already been released.
- `release(): void`: Releases the lock. Throws `LockReleasedError` if already released.
- `[Symbol.dispose](): void`: Releases the lock when exiting a `using` block. Does nothing if already released.

### Error Classes

All error classes extend `ErrorBase` (a subclass of `I18nErrorBase`) and include built-in English and Japanese messages. Additional languages can be registered with `setErrorMessage`.

- `DecoratorSupportError` (`name`: `"AsyncmuxDecoratorSupportError"`): Thrown when `@asyncmux` or `@asyncmux.readonly` is used in a non-Stage 3 decorator environment.
- `LockReleasedError` (`name`: `"AsyncmuxLockReleasedError"`): Thrown when `release()` is called on an already-released `AsyncmuxLock`.
- `ReentrantLockError` (`name`: `"AsyncmuxReentrantLockError"`): Thrown when a conflicting reentrant lock request is detected while reentrancy prevention is active.

## Best Practices

### 1. Always release locks with `using` or `try ... finally`

If an exception skips `release()`, subsequent lock requests for the same key or instance wait indefinitely. Always release locks with `using _lock = await mux.lock()` or `try ... finally`.

### 2. Use keyed locks for independent resources and reserve global locks

A keyless `mux.lock()` blocks all keyed locks. Use `mux.lock(resourceId)` for operations targeting independent resources such as user IDs or file paths, and reserve global locks for operations that genuinely require exclusive access across all keys.

### 3. Combine code structure with `preventReentrancy` to avoid deadlocks

Requesting a conflicting lock while already holding one causes a self-deadlock. Extract shared internal logic into private unlocked methods so locked methods do not call other locked methods on the same instance. In Node.js and Bun, enable `new Asyncmux({ preventReentrancy: true })` to catch accidental reentrancy early with `ReentrantLockError`.

### 4. Use `@asyncmux` decorators only with Stage 3 decorator support

`@asyncmux` and `@asyncmux.readonly` require Stage 3 decorators and throw `DecoratorSupportError` under legacy TypeScript `experimentalDecorators: true`. In projects using legacy decorators, call `await asyncmux(this)` or `await asyncmux.readonly(this)` as functions instead.
