export type RuleType = 'limit_order' | 'scheduled' | 'instant'
export type RuleAction = 'swap' | 'bridge' | 'send'
export type ActionStatus =
  | 'pending'
  | 'executing'
  | 'awaiting_approval'
  | 'executed'
  | 'denied'
  | 'timeout'
  | 'error'
  | 'dry_run'
  | 'skipped'

/** A fully-resolved transaction request the worker can hand to waap-cli. */
export interface TxRequest {
  chainId: number
  to: string
  /** value in ETH units (waap-cli --value), e.g. "0.01" */
  valueEth?: string
  /** 0x calldata for contract interactions */
  data?: string
  /** estimated USD value, used for app-level limits + privilege accounting */
  usdValue: number
  summary: string
  ruleId?: string
  actionType: RuleAction | 'approve'
}

export interface ExecResult {
  status: ActionStatus
  txHash?: string
  error?: string
  actionId: string
  usedPrivilege: boolean
}
