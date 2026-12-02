import { describe, expect, it } from "vitest";
import { classifyRefusal } from "../stats.js";

describe("classifyRefusal", () => {
  it("sorts the chain's refusal reasons", () => {
    expect(classifyRefusal("per-tx limit 1000000erc20/0x9714 exceeded (attempted 10000000): spending limit exceeded")).toBe("perTxLimit");
    expect(classifyRefusal("daily limit 3000000erc20/0x9714 exceeded (attempted 3200000): spending limit exceeded")).toBe("dailyLimit");
    expect(classifyRefusal("execution reverted: evm transaction execution failed")).toBe("reverted");
    expect(classifyRefusal("linked key is unbound or revoked")).toBe("other");
  });
});
