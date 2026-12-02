import { qorechainRegistry } from "@qorechain/sdk";

/**
 * `cosmos.evm.erc20.v1.MsgConvertCoin`: turns the bank coin `erc20:<contract>` back into the ERC-20 balance of the
 * receiver's 0x address. The faucet pays fUSD as that bank coin; the vault moves fUSD as an ERC-20. The SDK's
 * registry has no type for this message, so it is encoded here by hand (proto3: coin = 1, receiver = 2, sender = 3).
 */
export const MSG_CONVERT_COIN = "/cosmos.evm.erc20.v1.MsgConvertCoin";

export interface ConvertCoin {
  coin: { denom: string; amount: string };
  receiver: string;
  sender: string;
}

function varint(n: number): number[] {
  const out: number[] = [];
  while (n > 0x7f) {
    out.push((n & 0x7f) | 0x80);
    n >>>= 7;
  }
  out.push(n);
  return out;
}

function field(no: number, bytes: Uint8Array): number[] {
  return [...varint((no << 3) | 2), ...varint(bytes.length), ...bytes];
}

const utf8 = (s: string) => new TextEncoder().encode(s);

export function encodeConvertCoin(m: ConvertCoin): Uint8Array {
  const coin = Uint8Array.from([...field(1, utf8(m.coin.denom)), ...field(2, utf8(m.coin.amount))]);
  return Uint8Array.from([...field(1, coin), ...field(2, utf8(m.receiver)), ...field(3, utf8(m.sender))]);
}

const ConvertCoinType = {
  encode: (m: ConvertCoin) => ({ finish: () => encodeConvertCoin(m) }),
  decode: () => {
    throw new Error("decode not needed");
  },
  fromPartial: (m: ConvertCoin) => m,
};

/** `/qorechain.pqc.v1.MsgRegisterKEMKey`, already encoded by @qorechain/qoreseal's buildRegisterKemKeyMessage: passed through. */
export const MSG_REGISTER_KEM_KEY = "/qorechain.pqc.v1.MsgRegisterKEMKey";
const Encoded = {
  encode: (m: Uint8Array) => ({ finish: () => m }),
  decode: () => {
    throw new Error("decode not needed");
  },
  fromPartial: (m: Uint8Array) => m,
};

export function registryWithConvert() {
  return qorechainRegistry([
    [MSG_CONVERT_COIN, ConvertCoinType as never],
    [MSG_REGISTER_KEM_KEY, Encoded as never],
  ]);
}
