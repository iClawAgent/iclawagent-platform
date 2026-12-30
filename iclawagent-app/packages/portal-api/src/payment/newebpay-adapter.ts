/**
 * NewebPay (藍新金流) Adapter — Phase 1 Stub.
 *
 * This adapter will be fully implemented in Phase 2 when Taiwan-local
 * payment processing is enabled. For now, all methods throw
 * "not_implemented" to indicate the adapter is not yet active.
 */

export interface NewebPayCheckoutParams {
  memberId: string;
  email: string;
  plan: "plus" | "pro";
  returnUrl: string;
}

export interface NewebPayCheckoutResult {
  formHtml: string;
  merchantOrderNo: string;
}

export async function createPeriodicPayment(
  _params: NewebPayCheckoutParams,
): Promise<NewebPayCheckoutResult> {
  throw new Error("newebpay_not_implemented");
}

export function verifyNotify(
  _tradeInfo: string,
  _tradeSha: string,
): boolean {
  throw new Error("newebpay_not_implemented");
}

export async function queryTransaction(
  _merchantOrderNo: string,
): Promise<unknown> {
  throw new Error("newebpay_not_implemented");
}
