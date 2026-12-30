import { describe, it, expect, vi } from "vitest";
import { RollbackStack } from "../lib/rollback.js";

describe("RollbackStack", () => {
  it("executes rollbacks in reverse order", async () => {
    const order: string[] = [];
    const stack = new RollbackStack();

    stack.push("step-1", async () => {
      order.push("step-1");
    });
    stack.push("step-2", async () => {
      order.push("step-2");
    });
    stack.push("step-3", async () => {
      order.push("step-3");
    });

    await stack.execute();

    expect(order).toEqual(["step-3", "step-2", "step-1"]);
  });

  it("continues executing even if one rollback fails", async () => {
    const order: string[] = [];
    const stack = new RollbackStack();

    stack.push("ok-1", async () => {
      order.push("ok-1");
    });
    stack.push("fail", async () => {
      throw new Error("rollback failed");
    });
    stack.push("ok-2", async () => {
      order.push("ok-2");
    });

    await stack.execute();

    expect(order).toEqual(["ok-2", "ok-1"]);
  });

  it("clears the stack after execution", async () => {
    const fn = vi.fn();
    const stack = new RollbackStack();
    stack.push("step", fn);

    await stack.execute();
    expect(fn).toHaveBeenCalledOnce();

    fn.mockClear();
    await stack.execute();
    expect(fn).not.toHaveBeenCalled();
  });

  it("clear() empties the stack without executing", async () => {
    const fn = vi.fn();
    const stack = new RollbackStack();
    stack.push("step", fn);
    stack.clear();

    await stack.execute();
    expect(fn).not.toHaveBeenCalled();
  });

  it("handles empty stack gracefully", async () => {
    const stack = new RollbackStack();
    await expect(stack.execute()).resolves.toBeUndefined();
  });
});
