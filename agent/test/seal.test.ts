import { describe, expect, it } from "vitest";
import { deriveSealKeys, recipientOf, seal } from "@qorechain/qoreseal";
import { generateMnemonic } from "@qorechain/sdk";
import { BILL_PURPOSE, openBill } from "../src/seal.js";

const file = (mnemonic: string) => ({ version: 1 as const, createdAt: "", mnemonic, agentEd25519Seed: "00".repeat(32) });

describe("sealed bill", () => {
  it("opens only with the agent's key and only for the same mandate", () => {
    const agent = file(generateMnemonic(256));
    const other = file(generateMnemonic(256));
    const keys = deriveSealKeys({ mnemonic: agent.mnemonic, index: 1 });
    const aad = new Uint8Array(32).fill(7);
    const envelope = seal({ chainId: "qorechain-diana", purpose: BILL_PURPOSE, recipients: [recipientOf(keys)], plaintext: new TextEncoder().encode("bill"), aad, mode: "mlkem" });
    expect(openBill("qorechain-diana", envelope, agent, aad)).toBe("bill");
    expect(() => openBill("qorechain-diana", envelope, other, aad)).toThrow();
    expect(() => openBill("qorechain-diana", envelope, agent, new Uint8Array(32).fill(8))).toThrow();
    const tampered = envelope.slice();
    tampered[tampered.length - 5] ^= 1;
    expect(() => openBill("qorechain-diana", tampered, agent, aad)).toThrow();
  });
});
