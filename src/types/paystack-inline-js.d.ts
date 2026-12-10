// @paystack/inline-js ships no typings — the subset we use (InlineJS v2).
declare module "@paystack/inline-js" {
  export interface PaystackPopupCallbacks {
    onSuccess?: (transaction: { id: number; reference: string; message: string }) => void;
    onLoad?: (response: { id: number; customer: Record<string, unknown>; accessCode: string }) => void;
    onCancel?: () => void;
    onError?: (error: { message: string }) => void;
  }

  export default class PaystackPop {
    resumeTransaction(accessCode: string, callbacks?: PaystackPopupCallbacks): unknown;
  }
}
