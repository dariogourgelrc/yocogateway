import { NextRequest } from "next/server";

// --- Mocks ---
const mockProduct = {
  id: "prod-1",
  user_id: "user-1",
  type: "digital" as const,
  slug: "test-product",
  name: "Test Product",
  description: "",
  price: 5000,
  pay_what_you_want: false,
  currency: "NAD",
  regional_pricing: {},
  image_url: "",
  delivery_url: "",
  upsell_url: null,
  back_redirect_url: null,
  remarketing_enabled: false,
  remarketing_offer_1: null,
  remarketing_offer_2: null,
  remarketing_offer_3: null,
  stripe_secret_key: "sk_test",
  stripe_publishable_key: "pk_test",
  payment_provider: "stripe" as const,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
  order_bumps: [],
  product_trackers: [],
};

const mockBumps = [
  {
    id: "bump-1",
    product_id: "prod-1",
    name: "Extra Guide",
    description: "",
    price: 1000,
    image_url: "",
    sort_order: 0,
    created_at: new Date().toISOString(),
  },
];

const mockOrder = {
  id: "order-1",
  product_id: "prod-1",
  yoco_payment_id: null,
  status: "pending" as const,
  buyer_name: "John",
  buyer_email: "john@example.com",
  buyer_phone: "+264811234567",
  total_amount: 5000,
  currency: "NAD",
  tracking_params: {},
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

const mockOrderItems = [
  {
    id: "item-1",
    order_id: "order-1",
    type: "product",
    reference_id: "prod-1",
    name: "Test Product",
    price: 5000,
    created_at: new Date().toISOString(),
  },
];

const mockStripeSession = {
  id: "stripe-session-1",
  clientSecret: "secret-1",
};

jest.mock("@/lib/db/products", () => ({
  getProductById: jest.fn().mockImplementation((id: string) => {
    if (id === "prod-1") return Promise.resolve(mockProduct);
    throw new Error(`Failed to fetch product by id "${id}": not found`);
  }),
}));

jest.mock("@/lib/db/order-bumps", () => ({
  getOrderBumps: jest.fn().mockResolvedValue(mockBumps),
}));

jest.mock("@/lib/db/product-trackers", () => ({
  getProductTrackers: jest.fn().mockResolvedValue([]),
}));

jest.mock("@/lib/db/orders", () => ({
  createOrder: jest.fn().mockResolvedValue(mockOrder),
}));

jest.mock("@/lib/db/order-items", () => ({
  createOrderItems: jest.fn().mockResolvedValue(mockOrderItems),
}));

jest.mock("@/lib/db/product-offers", () => ({
  getOfferById: jest.fn().mockResolvedValue(null),
}));

jest.mock("@/lib/stripe/create-session", () => ({
  createStripeSession: jest.fn().mockResolvedValue(mockStripeSession),
}));

jest.mock("@/lib/whop/create-session", () => ({
  createWhopSession: jest.fn(),
  resolveWhopCurrency: jest.fn((currency: string) => currency.toLowerCase()),
}));

jest.mock("@/lib/paystack/client", () => ({
  ...jest.requireActual("@/lib/paystack/client"),
  initializeTransaction: jest.fn(),
}));

jest.mock("@/lib/paystack/credentials", () => ({
  getPaystackSecretKey: jest.fn().mockResolvedValue("sk_test_paystack"),
  getPaystackSplitCode: jest.fn().mockResolvedValue("SPL_main"),
}));

jest.mock("@/lib/trackers/server-registry", () => ({
  fireServerTrackers: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("@/lib/supabase/server", () => ({
  createServerClient: () => ({
    from: () => ({
      update: () => ({
        eq: () => Promise.resolve({ data: null, error: null }),
      }),
    }),
  }),
}));

import { POST } from "./route";
import { createOrder } from "@/lib/db/orders";
import { getProductById } from "@/lib/db/products";
import { createStripeSession } from "@/lib/stripe/create-session";
import { initializeTransaction } from "@/lib/paystack/client";
import { getPaystackSecretKey } from "@/lib/paystack/credentials";

function makeRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest("http://localhost:3000/api/checkout/prod-1", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

const validBody = {
  buyer_name: "John Doe",
  buyer_email: "john@example.com",
  buyer_phone: "+264811234567",
  selected_bump_ids: [],
  tracking_params: {
    src: null,
    sck: null,
    utm_source: null,
    utm_campaign: null,
    utm_medium: null,
    utm_content: null,
    utm_term: null,
  },
};

const params = Promise.resolve({ productId: "prod-1" });

beforeEach(() => {
  jest.clearAllMocks();
  mockProduct.pay_what_you_want = false;
  (createOrder as jest.Mock).mockResolvedValue(mockOrder);
  (getProductById as jest.Mock).mockImplementation((id: string) => {
    if (id === "prod-1") return Promise.resolve(mockProduct);
    throw new Error(`Failed to fetch product by id "${id}": not found`);
  });
  (createStripeSession as jest.Mock).mockResolvedValue(mockStripeSession);
});

describe("POST /api/checkout/[productId]", () => {
  // --- Happy path ---
  it("creates order and returns Stripe checkout details on valid request", async () => {
    const res = await POST(makeRequest(validBody), { params });
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.order_id).toBe("order-1");
    expect(json.client_secret).toBe(mockStripeSession.clientSecret);
  });

  // --- Validation ---
  // Only the email is required (Paystack needs it); name and phone are optional
  it("accepts an order without buyer_name or buyer_phone", async () => {
    const res = await POST(
      makeRequest({ ...validBody, buyer_name: "", buyer_phone: "" }),
      { params }
    );
    expect(res.status).toBe(200);
    expect(createOrder).toHaveBeenCalledWith(
      expect.objectContaining({ buyer_name: "", buyer_phone: "" })
    );
  });

  it("returns 400 when buyer_email is missing", async () => {
    const res = await POST(
      makeRequest({ ...validBody, buyer_email: "" }),
      { params }
    );
    expect(res.status).toBe(400);
  });

  it("returns 400 for invalid email format", async () => {
    const res = await POST(
      makeRequest({ ...validBody, buyer_email: "not-an-email" }),
      { params }
    );
    const json = await res.json();

    expect(res.status).toBe(400);
    expect(json.error).toBe("Invalid email address");
  });

  // --- Security: server-side price calculation ---
  it("calculates total server-side, ignoring any client total", async () => {
    const res = await POST(
      makeRequest({ ...validBody, total: 1 }),
      { params }
    );
    expect(res.status).toBe(200);

    // Order should be created with server-calculated price (5000), not client's "1"
    expect(createOrder).toHaveBeenCalledWith(
      expect.objectContaining({ total_amount: 5000 })
    );
  });

  it("includes bump prices in server-side total", async () => {
    const res = await POST(
      makeRequest({ ...validBody, selected_bump_ids: ["bump-1"] }),
      { params }
    );
    expect(res.status).toBe(200);

    // Product (5000) + bump (1000) = 6000
    expect(createOrder).toHaveBeenCalledWith(
      expect.objectContaining({ total_amount: 6000 })
    );
  });

  it("uses the buyer-selected price when flexible pricing is enabled", async () => {
    mockProduct.pay_what_you_want = true;
    const res = await POST(
      makeRequest({ ...validBody, custom_price: 3250, selected_bump_ids: ["bump-1"] }),
      { params }
    );

    expect(res.status).toBe(200);
    expect(createOrder).toHaveBeenCalledWith(
      expect.objectContaining({ total_amount: 4250 })
    );
  });

  it("rejects buyer-selected prices below the 2.00 minimum", async () => {
    mockProduct.pay_what_you_want = true;
    const res = await POST(makeRequest({ ...validBody, custom_price: 199 }), { params });

    expect(res.status).toBe(400);
    expect(createOrder).not.toHaveBeenCalled();
  });

  it("requires a valid buyer-selected price for flexible products", async () => {
    mockProduct.pay_what_you_want = true;
    const res = await POST(makeRequest(validBody), { params });

    expect(res.status).toBe(400);
    expect(createOrder).not.toHaveBeenCalled();
  });

  it("ignores bump IDs that don't belong to this product", async () => {
    const res = await POST(
      makeRequest({
        ...validBody,
        selected_bump_ids: ["bump-from-other-product"],
      }),
      { params }
    );
    expect(res.status).toBe(200);

    // Only product price, no bumps matched
    expect(createOrder).toHaveBeenCalledWith(
      expect.objectContaining({ total_amount: 5000 })
    );
  });

  // --- Input sanitization ---
  it("trims and lowercases email", async () => {
    const res = await POST(
      makeRequest({ ...validBody, buyer_email: "  John@Example.COM  " }),
      { params }
    );
    expect(res.status).toBe(200);

    expect(createOrder).toHaveBeenCalledWith(
      expect.objectContaining({ buyer_email: "john@example.com" })
    );
  });

  // --- Error cases ---
  it("returns 500 when product is not found", async () => {
    const notFoundParams = Promise.resolve({ productId: "nonexistent" });
    const res = await POST(makeRequest(validBody), {
      params: notFoundParams,
    });
    expect(res.status).toBe(500);
  });

  // --- Paystack ---
  describe("with Paystack as the provider", () => {
    beforeEach(() => {
      (getProductById as jest.Mock).mockResolvedValue({ ...mockProduct, payment_provider: "paystack" });
      (initializeTransaction as jest.Mock).mockResolvedValue({
        authorization_url: "https://checkout.paystack.com/abc",
        access_code: "access-abc",
        reference: "order-1",
      });
    });

    it("initializes a Paystack transaction and returns the access code", async () => {
      const res = await POST(makeRequest(validBody), { params });
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json).toMatchObject({
        order_id: "order-1",
        provider: "paystack",
        paystack_access_code: "access-abc",
        paystack_reference: "order-1",
      });
      expect(createStripeSession).not.toHaveBeenCalled();
    });

    it("uses the order id as reference and charges NAD as ZAR in cents", async () => {
      await POST(makeRequest(validBody), { params });

      expect(initializeTransaction).toHaveBeenCalledWith(
        expect.objectContaining({
          secretKey: "sk_test_paystack",
          email: "john@example.com",
          amountInCents: 5000,
          currency: "ZAR",
          reference: "order-1",
          splitCode: "SPL_main",
        })
      );
    });

    it("returns 500 when no Paystack key is configured", async () => {
      (getPaystackSecretKey as jest.Mock).mockResolvedValueOnce(null);
      const res = await POST(makeRequest(validBody), { params });
      expect(res.status).toBe(500);
      expect(initializeTransaction).not.toHaveBeenCalled();
    });
  });

  it("returns 500 when Stripe API fails", async () => {
    (createStripeSession as jest.Mock).mockRejectedValueOnce(
      new Error("Stripe API down")
    );

    const res = await POST(makeRequest(validBody), { params });
    const json = await res.json();

    expect(res.status).toBe(500);
    expect(json.error).toContain("Stripe API down");
  });
});
