/**
 * @jest-environment node
 */
jest.mock("@/lib/db/user-settings", () => ({ getUserSettings: jest.fn() }));

import { getPaystackSplitCode } from "./credentials";
import { getUserSettings } from "@/lib/db/user-settings";

const ACCOUNT = { paystack_secret_key: "sk_live_account", paystack_split_code: "SPL_account" };

beforeEach(() => (getUserSettings as jest.Mock).mockResolvedValue(ACCOUNT));

describe("getPaystackSplitCode", () => {
  it("uses the product's own split first", async () => {
    await expect(
      getPaystackSplitCode({ paystack_split_code: "SPL_product", paystack_secret_key: null, user_id: "u1" })
    ).resolves.toBe("SPL_product");
  });

  it("falls back to the account split for products on the account keys", async () => {
    await expect(
      getPaystackSplitCode({ paystack_split_code: null, paystack_secret_key: null, user_id: "u1" })
    ).resolves.toBe("SPL_account");
  });

  it("also applies it when the product's own key is the account's key (same Paystack account)", async () => {
    await expect(
      getPaystackSplitCode({ paystack_split_code: null, paystack_secret_key: "sk_live_account", user_id: "u1" })
    ).resolves.toBe("SPL_account");
  });

  it("doesn't apply it to a product on a different Paystack account", async () => {
    await expect(
      getPaystackSplitCode({ paystack_split_code: null, paystack_secret_key: "sk_live_other", user_id: "u1" })
    ).resolves.toBeNull();
  });

  it("returns null when there's no split anywhere", async () => {
    (getUserSettings as jest.Mock).mockResolvedValue({ ...ACCOUNT, paystack_split_code: "" });
    await expect(
      getPaystackSplitCode({ paystack_split_code: null, paystack_secret_key: null, user_id: "u1" })
    ).resolves.toBeNull();
  });
});
