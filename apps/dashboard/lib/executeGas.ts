export const EXECUTE_GAS_CAP = 1_000_000n

export function bufferedExecuteGas(estimate: bigint): bigint {
  if (estimate > EXECUTE_GAS_CAP) {
    throw new Error('This run needs more gas than the wallet allows. Try again later.')
  }
  const buffered = (estimate * 130n) / 100n + 50_000n
  return buffered > EXECUTE_GAS_CAP ? EXECUTE_GAS_CAP : buffered
}
