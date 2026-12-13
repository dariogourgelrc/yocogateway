/**
 * @jest-environment node
 */
import { resolveOfferPrice, safeNextUrl } from "./offer";
import { withUpsellToken } from "./token";

jest.mock("@/lib/db/products", () => ({ getProductById: jest.fn(), getProductBySlug: jest.fn() }));
jest.mock("@/lib/db/orders", () => ({
  acquireChargeLock: jest.fn(),
  createOrder: jest.fn(),
  getOrderById: jest.fn(),
  getOrderByUpsellToken: jest.fn(),
  getUpsellOrder: jest.fn(),
  releaseChargeLock: jest.fn(),
  updateOrderFields: jest.fn(),
}));
jest.mock("@/lib/db/order-items", () => ({ createOrderItems: jest.fn() }));
jest.mock("@/lib/db/product-offers", () => ({ getOffersByProductId: jest.fn() }));
jest.mock("@/lib/db/product-trackers", () => ({ getProductTrackers: jest.fn().mockResolvedValue([]) }));
jest.mock("@/lib/paystack/credentials", () => ({
  getPaystackSecretKey: jest.fn(),
  getPaystackSplitCode: jest.fn().mockResolvedValue("SPL_offer"),
}));
jest.mock("@/lib/paystack/client", () => ({
  ...jest.requireActual("@/lib/paystack/client"),
  chargeAuthorization: jest.fn(),
  initializeTransaction: jest.fn(),
  verifyTransaction: jest.fn(),
}));
jest.mock("@/lib/orders/fulfill", () => ({ fulfillPaidOrder: jest.fn().mockResolvedValue(true) }));
jest.mock("@/lib/utils/event-id", () => ({ generateEventId: () => "evt-new" }));

import { chargeUpsell, chargeUpsellCart, confirmUpsell } from "./service";
import * as orders from "@/lib/db/orders";
import * as products from "@/lib/db/products";
import * as paystack from "@/lib/paystack/client";
import * as productOffers from "@/lib/db/product-offers";
import { getPaystackSecretKey } from "@/lib/paystack/credentials";
import { fulfillPaidOrder } from "@/lib/orders/fulfill";

const APP = "https://pay.example.com";
const TOKEN = "tok_abcdefghijklmnopqrstuvwxyz";

const parent = {
  id: "parent-1",
  product_id: "main-prod",
  status: "paid",
  buyer_name: "Thandi",
  buyer_email: "thandi@example.com",
  buyer_phone: "+27821234567",
  currency: "ZAR",
  total_amount: 34900,
  tracking_params: { utm_source: "fb", event_id: "evt-1" },
  shipping_address: { address_line: "1 Long St", city: "Cape Town", postal_code: "8001", country: "South Africa" },
  payment_authorization_code: "AUTH_123",
  payment_authorization_reusable: true,
  yoco_payment_id: "parent-1",
};

const mainProduct = { id: "main-prod", user_id: "owner-1", payment_provider: "paystack" };

const offer = {
  id: "offer-prod",
  user_id: "owner-1",
  slug: "warranty",
  name: "Extended warranty",
  type: "digital",
  price: 9900,
  currency: "ZAR",
  regional_pricing: {},
  payment_provider: "paystack",
  upsell_url: null,
  checkout_language: "en",
  product_trackers: [{ type: "facebook", side: "client", tracker_id: "PIXEL1" }],
};

const child = {
  id: "child-1",
  product_id: "offer-prod",
  parent_order_id: "parent-1",
  status: "pending",
  total_amount: 9900,
  currency: "ZAR",
  tracking_params: { utm_source: "fb", event_id: "evt-new" },
  yoco_payment_id: null,
};

const configuredOffers = [
  { id: "offer-tv", product_id: "main-prod", slug: "tv-speaker", name: "TV and speaker", price: 99900 },
  { id: "offer-pool", product_id: "main-prod", slug: "pool", name: "Foldable pool", price: 45900 },
];

beforeEach(() => {
  jest.clearAllMocks();
  (orders.getOrderByUpsellToken as jest.Mock).mockResolvedValue({ ...parent });
  (products.getProductById as jest.Mock).mockImplementation((id: string) =>
    Promise.resolve(id === "main-prod" ? mainProduct : offer)
  );
  (products.getProductBySlug as jest.Mock).mockResolvedValue({ ...offer });
  (productOffers.getOffersByProductId as jest.Mock).mockResolvedValue(configuredOffers);
  (orders.getUpsellOrder as jest.Mock).mockResolvedValue(null);
  (orders.createOrder as jest.Mock).mockResolvedValue({ ...child });
  (orders.getOrderById as jest.Mock).mockResolvedValue({ ...child, order_items: [] });
  (orders.acquireChargeLock as jest.Mock).mockResolvedValue(true);
  (orders.releaseChargeLock as jest.Mock).mockResolvedValue(undefined);
  (orders.updateOrderFields as jest.Mock).mockResolvedValue(undefined);
  (getPaystackSecretKey as jest.Mock).mockResolvedValue("sk_test_same");
  (paystack.chargeAuthorization as jest.Mock).mockResolvedValue({ status: "success", amount: 9900, currency: "ZAR" });
  (paystack.initializeTransaction as jest.Mock).mockResolvedValue({ access_code: "acc_popup", reference: "x" });
});

describe("resolveOfferPrice", () => {
  const p = { price: 9900, currency: "ZAR", regional_pricing: { NAD: 9500 } };
  it("uses the offer price in its own currency", () => {
    expect(resolveOfferPrice(p, "ZAR", false)).toEqual({ amount: 9900, currency: "ZAR" });
  });
  it("uses the regional price matching the first purchase's currency", () => {
    expect(resolveOfferPrice(p, "NAD", false)).toEqual({ amount: 9500, currency: "NAD" });
  });
  it("falls back to the base price when there is no regional price", () => {
    expect(resolveOfferPrice(p, "USD", false)).toEqual({ amount: 9900, currency: "ZAR" });
  });
  it("keeps a fixed offer-slug price", () => {
    expect(resolveOfferPrice(p, "NAD", true)).toEqual({ amount: 9900, currency: "ZAR" });
  });
});

describe("safeNextUrl / withUpsellToken", () => {
  it("accepts only absolute http(s) URLs", () => {
    expect(safeNextUrl("https://shop.com/next")).toBe("https://shop.com/next");
    expect(safeNextUrl("javascript:alert(1)")).toBeNull();
    expect(safeNextUrl("/relative")).toBeNull();
    expect(safeNextUrl(42)).toBeNull();
  });
  it("adds the ot param, keeping existing params", () => {
    expect(withUpsellToken("https://shop.com/o?a=1", "T")).toBe("https://shop.com/o?a=1&ot=T");
  });
});

describe("chargeUpsell", () => {
  it("charges the saved card and returns the next URL with the token", async () => {
    const res = await chargeUpsell({ token: TOKEN, offer: "warranty", next: "https://shop.com/thanks", appUrl: APP });

    expect(res.status).toBe("paid");
    expect(paystack.chargeAuthorization).toHaveBeenCalledWith(
      expect.objectContaining({
        authorizationCode: "AUTH_123",
        email: "thandi@example.com",
        amountInCents: 9900,
        currency: "ZAR",
        splitCode: "SPL_offer",
      })
    );
    expect(fulfillPaidOrder).toHaveBeenCalled();
    if (res.status === "paid") {
      expect(res.next_url).toBe(`https://shop.com/thanks?ot=${TOKEN}`);
      expect(res.purchase?.pixel_ids).toEqual(["PIXEL1"]);
    }
  });

  it("copies the buyer's details and address from the first purchase", async () => {
    (products.getProductBySlug as jest.Mock).mockResolvedValue({ ...offer, type: "physical" });
    await chargeUpsell({ token: TOKEN, offer: "warranty", appUrl: APP });
    expect(orders.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        buyer_name: "Thandi",
        buyer_email: "thandi@example.com",
        buyer_phone: "+27821234567",
        shipping_address: parent.shipping_address,
        parent_order_id: "parent-1",
        total_amount: 9900,
      })
    );
  });

  it("opens the popup when the card isn't reusable", async () => {
    (orders.getOrderByUpsellToken as jest.Mock).mockResolvedValue({ ...parent, payment_authorization_reusable: false });
    const res = await chargeUpsell({ token: TOKEN, offer: "warranty", appUrl: APP });
    expect(res).toMatchObject({ status: "action_required", access_code: "acc_popup" });
    expect(paystack.chargeAuthorization).not.toHaveBeenCalled();
    expect(paystack.initializeTransaction).toHaveBeenCalledWith(expect.objectContaining({ splitCode: "SPL_offer" }));
  });

  it("opens the popup when the bank pauses the charge", async () => {
    (paystack.chargeAuthorization as jest.Mock).mockResolvedValue({ status: "failed", paused: true, amount: 9900, currency: "ZAR" });
    const res = await chargeUpsell({ token: TOKEN, offer: "warranty", appUrl: APP });
    expect(res.status).toBe("action_required");
  });

  it("checks Paystack before falling back when the charge call errors (no double charge)", async () => {
    (paystack.chargeAuthorization as jest.Mock).mockRejectedValue(new Error("timeout"));
    (paystack.verifyTransaction as jest.Mock).mockResolvedValue({ status: "success", amount: 9900, currency: "ZAR" });
    const res = await chargeUpsell({ token: TOKEN, offer: "warranty", appUrl: APP });
    expect(res.status).toBe("paid");
    expect(paystack.initializeTransaction).not.toHaveBeenCalled();
  });

  it("uses the popup when the offer is on a different Paystack account", async () => {
    (getPaystackSecretKey as jest.Mock).mockImplementation((p: { id: string }) =>
      Promise.resolve(p.id === "main-prod" ? "sk_a" : "sk_b")
    );
    const res = await chargeUpsell({ token: TOKEN, offer: "warranty", appUrl: APP });
    expect(res.status).toBe("action_required");
    expect(paystack.chargeAuthorization).not.toHaveBeenCalled();
  });

  it("refuses offers from another merchant", async () => {
    (products.getProductBySlug as jest.Mock).mockResolvedValue({ ...offer, user_id: "someone-else" });
    const res = await chargeUpsell({ token: TOKEN, offer: "warranty", appUrl: APP });
    expect(res).toMatchObject({ status: "error", code: "offer_not_allowed", httpStatus: 403 });
    expect(orders.createOrder).not.toHaveBeenCalled();
  });

  it("rejects an expired or unknown token", async () => {
    (orders.getOrderByUpsellToken as jest.Mock).mockResolvedValue(null);
    const res = await chargeUpsell({ token: TOKEN, offer: "warranty", appUrl: APP });
    expect(res).toMatchObject({ status: "error", code: "expired", httpStatus: 401 });
  });

  it("doesn't charge again when the offer was already bought", async () => {
    (orders.getUpsellOrder as jest.Mock).mockResolvedValue({ ...child, status: "paid" });
    const res = await chargeUpsell({ token: TOKEN, offer: "warranty", appUrl: APP });
    expect(res.status).toBe("already_paid");
    expect(paystack.chargeAuthorization).not.toHaveBeenCalled();
  });

  it("doesn't charge while another click holds the lock", async () => {
    (orders.acquireChargeLock as jest.Mock).mockResolvedValue(false);
    const res = await chargeUpsell({ token: TOKEN, offer: "warranty", appUrl: APP });
    expect(res.status).toBe("processing");
    expect(paystack.chargeAuthorization).not.toHaveBeenCalled();
  });

  it("goes to the success page when there's no next URL", async () => {
    const res = await chargeUpsell({ token: TOKEN, offer: "warranty", appUrl: APP });
    if (res.status !== "paid") throw new Error("expected paid");
    expect(res.next_url).toBe(`${APP}/checkout/warranty/success?lang=en&order_id=child-1`);
  });
});

describe("chargeUpsellCart", () => {
  it("creates one linked order using configured offer prices, not browser amounts", async () => {
    (orders.createOrder as jest.Mock).mockResolvedValue({ ...child, id: "cart-child", product_id: "main-prod", total_amount: 145800 });
    (orders.getOrderById as jest.Mock).mockResolvedValue({
      ...child,
      id: "cart-child",
      product_id: "main-prod",
      parent_order_id: "parent-1",
      total_amount: 145800,
      order_items: [],
    });
    (paystack.chargeAuthorization as jest.Mock).mockResolvedValue({ status: "success", amount: 145800, currency: "ZAR" });

    const result = await chargeUpsellCart({
      token: TOKEN,
      items: [
        { slug: "tv-speaker", quantity: 1, price: 1 },
        { slug: "pool", quantity: 1 },
      ],
      next: "https://shop.example/thanks",
      appUrl: APP,
    });

    expect(result.status).toBe("paid");
    expect(orders.createOrder).toHaveBeenCalledWith(expect.objectContaining({
      product_id: "main-prod",
      parent_order_id: "parent-1",
      total_amount: 145800,
    }));
    expect(paystack.chargeAuthorization).toHaveBeenCalledWith(expect.objectContaining({ amountInCents: 145800 }));
  });

  it("rejects slugs that are not configured under the original product", async () => {
    const result = await chargeUpsellCart({
      token: TOKEN,
      items: [{ slug: "unlisted", quantity: 1 }],
      appUrl: APP,
    });

    expect(result).toMatchObject({ status: "error", code: "offer_not_allowed", httpStatus: 403 });
    expect(orders.createOrder).not.toHaveBeenCalled();
    expect(paystack.chargeAuthorization).not.toHaveBeenCalled();
  });

  it("does not start a new charge while an earlier cart reference is pending", async () => {
    (orders.getUpsellOrder as jest.Mock).mockResolvedValue({
      ...child,
      id: "cart-child",
      product_id: "main-prod",
      yoco_payment_id: "existing-cart-reference",
      tracking_params: {
        upsell_cart_key: "offer-pool:1:45900|offer-tv:1:99900",
      },
    });
    (orders.getOrderById as jest.Mock).mockResolvedValue({ ...child, id: "cart-child", order_items: [{ id: "i1" }] });
    (paystack.verifyTransaction as jest.Mock).mockResolvedValue({ status: "pending", amount: 145800, currency: "ZAR" });

    const result = await chargeUpsellCart({
      token: TOKEN,
      items: [{ slug: "tv-speaker", quantity: 1 }, { slug: "pool", quantity: 1 }],
      appUrl: APP,
    });

    expect(result.status).toBe("processing");
    expect(paystack.chargeAuthorization).not.toHaveBeenCalled();
    expect(paystack.initializeTransaction).not.toHaveBeenCalled();
  });
});

describe("confirmUpsell", () => {
  beforeEach(() => {
    (orders.getOrderById as jest.Mock).mockResolvedValue({ ...child, yoco_payment_id: "child-1-abcp", order_items: [] });
  });

  it("verifies the popup payment with Paystack before finishing", async () => {
    (paystack.verifyTransaction as jest.Mock).mockResolvedValue({ status: "success", amount: 9900, currency: "ZAR" });
    const res = await confirmUpsell({ token: TOKEN, orderId: "child-1", appUrl: APP });
    expect(res.status).toBe("paid");
    expect(paystack.verifyTransaction).toHaveBeenCalledWith("sk_test_same", "child-1-abcp");
  });

  it("returns 402 while Paystack hasn't confirmed", async () => {
    (paystack.verifyTransaction as jest.Mock).mockResolvedValue({ status: "abandoned", amount: 9900, currency: "ZAR" });
    const res = await confirmUpsell({ token: TOKEN, orderId: "child-1", appUrl: APP });
    expect(res).toMatchObject({ status: "error", httpStatus: 402 });
    expect(fulfillPaidOrder).not.toHaveBeenCalled();
  });

  it("refuses an order that belongs to another purchase", async () => {
    (orders.getOrderById as jest.Mock).mockResolvedValue({ ...child, parent_order_id: "other" });
    const res = await confirmUpsell({ token: TOKEN, orderId: "child-1", appUrl: APP });
    expect(res).toMatchObject({ status: "error", httpStatus: 404 });
  });
});
