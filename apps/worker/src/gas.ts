export const EXECUTE_GAS_CAP = 1_000_000n;

export function bufferedExecuteGas(estimate: bigint): bigint {
  if (estimate > EXECUTE_GAS_CAP) {
    throw new Error(`execute gas estimate ${estimate} exceeds cap ${EXECUTE_GAS_CAP}`);
  }
  const buffered = (estimate * 130n) / 100n + 50_000n;
  return buffered > EXECUTE_GAS_CAP ? EXECUTE_GAS_CAP : buffered;
}

export function isLikelyOutOfGas(receipt: { status: string; gasUsed: bigint }, gas: bigint): boolean {
  return receipt.status === "reverted" && receipt.gasUsed * 100n >= gas * 98n;
}

export function retryExecuteGas(gas: bigint): bigint {
  const next = gas * 2n;
  return next > EXECUTE_GAS_CAP ? EXECUTE_GAS_CAP : next;
}
