/**
 * @jest-environment node
 */
import { createHmac } from "crypto";
import { verifyPaystackSignature } from "./verify-webhook";
import { resolvePaystackCurrency, isTransactionPaidFor, splitParams, validatePaystackSettings } from "./client";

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

describe("splitParams", () => {
  it("sends SPL_ codes as split_code", () => {
    expect(splitParams("SPL_abc123")).toEqual({ split_code: "SPL_abc123" });
  });
  it("sends ACCT_ codes as subaccount", () => {
    expect(splitParams(" ACCT_xyz ")).toEqual({ subaccount: "ACCT_xyz" });
  });
  it("sends nothing without a code", () => {
    expect(splitParams(null)).toEqual({});
    expect(splitParams("")).toEqual({});
  });
});

describe("validatePaystackSettings", () => {
  it("accepts matching test keys and a split code", () => {
    expect(
      validatePaystackSettings({ secretKey: "sk_test_1", publicKey: "pk_test_1", splitCode: "SPL_1" })
    ).toBeNull();
  });
  it("accepts a masked secret key coming back from the form", () => {
    expect(validatePaystackSettings({ secretKey: "sk_live••••1234", publicKey: "pk_live_1" })).toBeNull();
  });
  it("rejects a test key paired with a live key", () => {
    expect(validatePaystackSettings({ secretKey: "sk_live_1", publicKey: "pk_test_1" })).toMatch(/mesmo modo/);
  });
  it("catches the mismatch against an already-saved (masked) secret key", () => {
    expect(validatePaystackSettings({ secretKey: "sk_live••••1234", publicKey: "pk_test_1" })).toMatch(/mesmo modo/);
  });
  it("rejects keys pasted in the wrong field", () => {
    expect(validatePaystackSettings({ secretKey: "pk_live_1" })).toMatch(/Secret Key/);
    expect(validatePaystackSettings({ publicKey: "sk_live_1" })).toMatch(/Public Key/);
  });
  it("rejects a split code that isn't SPL_ or ACCT_", () => {
    expect(validatePaystackSettings({ splitCode: "abc" })).toMatch(/Split code/);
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
