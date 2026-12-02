import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestClient, createWalletClient, http, publicActions, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { mandateKey, mandateText, reportText, type Terms } from "../src/messages.js";

/**
 * Parity: the text the agent signs must be byte for byte the text the vault rebuilds for `pqcVerify`. Deploys the
 * compiled ImbangVault (contracts/out, from `forge build`) on a local anvil, with Mentari's MockPqc etched at the
 * precompile addresses, and compares both messages.
 */
const ROOT = new URL("../../", import.meta.url).pathname;
const FORGE_BIN = process.env.FOUNDRY_BIN ?? join(homedir(), ".foundry", "bin");
const PORT = 8600 + Math.floor(Math.random() * 300);
const RPC = `http://127.0.0.1:${PORT}`;
// anvil's first default account (public test key, holds only local anvil ETH).
const DEV = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");

const art = (name: string) => JSON.parse(readFileSync(join(ROOT, `contracts/out/${name}.sol/${name}.json`), "utf8"));
let anvil: ChildProcess;
const client = createTestClient({ chain: foundry, mode: "anvil", transport: http(RPC) }).extend(publicActions);
const wallet = createWalletClient({ chain: foundry, transport: http(RPC), account: DEV });

async function deploy(name: string, args: unknown[] = []): Promise<Address> {
  const a = art(name);
  const hash = await wallet.deployContract({ abi: a.abi, bytecode: a.bytecode.object as Hex, args });
  const r = await client.waitForTransactionReceipt({ hash });
  return r.contractAddress!;
}

beforeAll(async () => {
  anvil = spawn(join(FORGE_BIN, "anvil"), ["--port", String(PORT), "--silent"], { stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try {
      await client.getChainId();
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error("anvil did not start");
}, 20_000);

afterAll(() => {
  anvil?.kill();
});

describe("messages match ImbangVault byte for byte", () => {
  it("mandate and report text", async () => {
    const pqc = await deploy("MockPqc");
    const code = await client.getCode({ address: pqc });
    await client.setCode({ address: "0x0000000000000000000000000000000000000a01", bytecode: code! });
    await client.setCode({ address: "0x0000000000000000000000000000000000000a02", bytecode: code! });
    const mentari = await deploy("MockMentari");
    const fusd = await deploy("MockFusd");
    const vault = await deploy("ImbangVault", [fusd, mentari, "qorechain-diana"]);
    const abi = art("ImbangVault").abi;
    const now = BigInt(Math.floor(Date.now() / 1000));
    const t: Terms = {
      manager: "0x7248Bb00FD0352573e948dD7De73C883DbB71765",
      agent: "0x819Ebb9F7c1b21E2ac3A27E3AB63E5C89dD9714e",
      payee: "0xBD04823f4573dC74611Bbe66ebbBD70d4DdF1038",
      maxWh: 1500n,
      maxFusd: 2_500_050n,
      until: now + 86_400n,
      id: 42n,
      building: "Menara Sasa, Kuala Lumpur #3 & Co.",
    };
    const where = { vault, evmChainId: foundry.id };
    const onChain = await client.readContract({ address: vault, abi, functionName: "mandateText", args: [t] });
    expect(onChain).toBe(mandateText(t, where));
    expect(await client.readContract({ address: vault, abi, functionName: "keyOf", args: [t.manager, t.id] })).toBe(
      mandateKey(t.manager, t.id),
    );

    // Vault v2 escrows the budget at registration: give the manager fUSD and an allowance (anvil impersonation).
    const fabi = art("MockFusd").abi;
    await wallet.writeContract({ address: fusd, abi: fabi, functionName: "mint", args: [t.manager, t.maxFusd] });
    await client.impersonateAccount({ address: t.manager });
    await client.setBalance({ address: t.manager, value: 10n ** 18n });
    await client.waitForTransactionReceipt({
      hash: await wallet.writeContract({ account: t.manager, address: fusd, abi: fabi, functionName: "approve", args: [vault, t.maxFusd] }),
    });
    // Register with a mock signature so reportText can be read for a real mandate.
    const keys = { address: "0x0000000000000000000000000000000000000a02" as Address, abi: art("MockPqc").abi };
    const pub = `0x${"11".repeat(2592)}` as Hex;
    await wallet.writeContract({ ...keys, functionName: "setKey", args: [t.manager, true, 1, pub, true] });
    const msg = (await client.readContract({ address: vault, abi, functionName: "mandateMessage", args: [t] })) as Hex;
    const sig = (await client.readContract({ ...keys, functionName: "sign", args: [pub, msg] })) as Hex;
    await client.waitForTransactionReceipt({
      hash: await wallet.writeContract({ address: vault, abi, functionName: "registerMandate", args: [t, sig] }),
    });
    const key = mandateKey(t.manager, t.id);
    const onChainReport = await client.readContract({ address: vault, abi, functionName: "reportText", args: [key, 77n] });
    expect(onChainReport).toBe(reportText({ key, usedWh: 0n, paidFusd: 0n, payee: t.payee, retirement: 77n }, where));
  }, 60_000);
});
