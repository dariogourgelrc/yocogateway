/**
 * @jest-environment node
 */
import { createHmac } from "crypto";
import { verifyPaystackSignature } from "./verify-webhook";
import { resolvePaystackCurrency, isTransactionPaidFor } from "./client";

const SECRET = "sk_test_abc123";
const body = JSON.stringify({ event: "charge.success", data: { reference: "order-1", amount: 9900, currency: "ZAR", status: "success" } });
const sign = (raw: string, key = SECRET) => createHmac("sha512", key).update(raw).digest("hex");

describe("verifyPaystackSignature", () => {
  it("accepts a correct HMAC-SHA512 signature of the raw body", () => {
    expect(verifyPaystackSignature(body, sign(body), SECRET)).toBe(true);
  });

  it("accepts an uppercase hex signature", () => {
    expect(verifyPaystackSignature(body, sign(body).toUpperCase(), SECRET)).toBe(true);
  });

  it("rejects a signature made with another key", () => {
    expect(verifyPaystackSignature(body, sign(body, "sk_test_other"), SECRET)).toBe(false);
  });

  it("rejects a tampered body", () => {
    expect(verifyPaystackSignature(body.replace("9900", "1"), sign(body), SECRET)).toBe(false);
  });

  it("rejects a missing signature or key", () => {
    expect(verifyPaystackSignature(body, null, SECRET)).toBe(false);
    expect(verifyPaystackSignature(body, sign(body), "")).toBe(false);
  });
});

describe("resolvePaystackCurrency", () => {
  it("passes supported currencies through, uppercased", () => {
    expect(resolvePaystackCurrency("zar")).toBe("ZAR");
    expect(resolvePaystackCurrency("USD")).toBe("USD");
  });

  it("charges NAD as ZAR (1:1 peg)", () => {
    expect(resolvePaystackCurrency("NAD")).toBe("ZAR");
  });

  it("rejects currencies Paystack can't charge", () => {
    expect(() => resolvePaystackCurrency("BWP")).toThrow("not supported by Paystack");
    expect(() => resolvePaystackCurrency("EUR")).toThrow("not supported by Paystack");
  });
});

describe("isTransactionPaidFor", () => {
  const order = { total_amount: 9900, currency: "ZAR" };

  it("is true for a successful charge of the exact amount and currency", () => {
    expect(isTransactionPaidFor({ status: "success", amount: 9900, currency: "ZAR" }, order)).toBe(true);
  });

  it("matches a NAD order charged in ZAR", () => {
    expect(
      isTransactionPaidFor({ status: "success", amount: 9900, currency: "ZAR" }, { total_amount: 9900, currency: "NAD" })
    ).toBe(true);
  });

  it("is false for a different amount, currency or status", () => {
    expect(isTransactionPaidFor({ status: "success", amount: 100, currency: "ZAR" }, order)).toBe(false);
    expect(isTransactionPaidFor({ status: "success", amount: 9900, currency: "NGN" }, order)).toBe(false);
    expect(isTransactionPaidFor({ status: "abandoned", amount: 9900, currency: "ZAR" }, order)).toBe(false);
  });
});
