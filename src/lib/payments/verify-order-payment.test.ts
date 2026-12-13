/**
 * @jest-environment node
 */
const retrieveSession = jest.fn();
const listPayments = jest.fn();

jest.mock("stripe", () =>
  jest.fn().mockImplementation(() => ({ checkout: { sessions: { retrieve: retrieveSession } } }))
);
jest.mock("@/lib/whop/sdk", () => ({ getWhopClient: () => ({ payments: { list: listPayments } }) }));
jest.mock("@/lib/db/user-settings", () => ({ getUserSettings: jest.fn().mockResolvedValue(null) }));
jest.mock("@/lib/paystack/credentials", () => ({ getPaystackSecretKey: jest.fn().mockResolvedValue("sk_test") }));
jest.mock("@/lib/paystack/client", () => ({
  ...jest.requireActual("@/lib/paystack/client"),
  verifyTransaction: jest.fn(),
}));

import { verifyOrderPayment } from "./verify-order-payment";
import { verifyTransaction } from "@/lib/paystack/client";
import type { Order, Product } from "@/lib/supabase/types";

const order = { id: "order-1", yoco_payment_id: "cs_123", total_amount: 5000, currency: "ZAR" } as Order;
const stripeProduct = { payment_provider: "stripe", stripe_secret_key: "sk_live", user_id: "u1" } as Product;
const whopProduct = { payment_provider: "whop", whop_api_key: "apik", whop_company_id: "biz", user_id: "u1" } as Product;

beforeEach(() => jest.clearAllMocks());

describe("Stripe", () => {
  it("is paid only when the order's session is paid", async () => {
    retrieveSession.mockResolvedValue({ id: "cs_123", payment_status: "paid", metadata: { orderId: "order-1" } });
    await expect(verifyOrderPayment(order, stripeProduct, { stripeSessionId: "cs_123" })).resolves.toEqual({ paid: true });
  });

  it("rejects a callback without a session id (someone opening the URL by hand)", async () => {
    await expect(verifyOrderPayment(order, stripeProduct, {})).resolves.toEqual({ paid: false });
    expect(retrieveSession).not.toHaveBeenCalled();
  });

  it("rejects another order's session id", async () => {
    await expect(verifyOrderPayment(order, stripeProduct, { stripeSessionId: "cs_other" })).resolves.toEqual({ paid: false });
  });

  it("rejects an unpaid session", async () => {
    retrieveSession.mockResolvedValue({ id: "cs_123", payment_status: "unpaid", metadata: {} });
    await expect(verifyOrderPayment(order, stripeProduct, { stripeSessionId: "cs_123" })).resolves.toEqual({ paid: false });
  });
});

describe("Whop", () => {
  const whopOrder = { ...order, yoco_payment_id: "ch_whop" } as Order;

  it("is paid when the checkout configuration has a paid payment", async () => {
    listPayments.mockResolvedValue({ data: [{ status: "paid", substatus: "succeeded" }] });
    await expect(verifyOrderPayment(whopOrder, whopProduct)).resolves.toEqual({ paid: true });
    expect(listPayments).toHaveBeenCalledWith({ company_id: "biz", checkout_configuration_ids: ["ch_whop"] });
  });

  it("is not paid without a paid payment", async () => {
    listPayments.mockResolvedValue({ data: [{ status: "open", substatus: "pending" }] });
    await expect(verifyOrderPayment(whopOrder, whopProduct)).resolves.toEqual({ paid: false });
  });
});

describe("Paystack", () => {
  it("returns the card authorization for one-click upsells", async () => {
    (verifyTransaction as jest.Mock).mockResolvedValue({
      status: "success",
      amount: 5000,
      currency: "ZAR",
      authorization: { authorization_code: "AUTH_1", reusable: true },
    });
    const result = await verifyOrderPayment(order, { payment_provider: "paystack" } as Product);
    expect(result).toEqual({ paid: true, authorization: { authorization_code: "AUTH_1", reusable: true }, splitCode: null });
  });

  it("reports the split Paystack applied", async () => {
    (verifyTransaction as jest.Mock).mockResolvedValue({
      status: "success",
      amount: 5000,
      currency: "ZAR",
      split: { split_code: "SPL_abc" },
      subaccount: {},
    });
    const result = await verifyOrderPayment(order, { payment_provider: "paystack" } as Product);
    expect(result.splitCode).toBe("SPL_abc");
  });
});
