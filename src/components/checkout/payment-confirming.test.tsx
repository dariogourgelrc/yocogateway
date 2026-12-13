import { act, fireEvent, render, screen } from "@testing-library/react";
import {
  CONFIRM_AUTO_CONTINUE_MS,
  CONFIRM_SHOW_BUTTON_MS,
  PaymentConfirming,
} from "./payment-confirming";

function mockFetch(status: number, body: Record<string, unknown>) {
  global.fetch = jest.fn().mockResolvedValue({ ok: status < 400, status, json: async () => body }) as jest.Mock;
}

async function flush(ms = 0) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("PaymentConfirming", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const setup = () => {
    const onConfirmed = jest.fn();
    const onContinue = jest.fn();
    render(
      <PaymentConfirming
        statusUrl="/api/payment-callback?format=json&fallback=1&order_id=o1"
        buttonText="Show me the offers"
        onConfirmed={onConfirmed}
        onContinue={onContinue}
      />
    );
    return { onConfirmed, onContinue };
  };

  it("shows the verifying message and moves on once the payment is confirmed", async () => {
    mockFetch(200, { ok: true, redirect_url: "https://up.example/offer?ot=tok" });
    const { onConfirmed, onContinue } = setup();
    expect(screen.getByText(/verifying your purchase/i)).toBeInTheDocument();
    await flush();
    expect(onConfirmed).toHaveBeenCalledWith("https://up.example/offer?ot=tok");
    expect(onContinue).not.toHaveBeenCalled();
  });

  it("is always in English", () => {
    mockFetch(402, { pending: true });
    setup();
    expect(screen.getByText("Almost there!")).toBeInTheDocument();
  });

  it("offers the configured button when confirmation is slow", async () => {
    mockFetch(402, { pending: true, fallback_url: "https://up.example/offer?ot=tok" });
    const { onConfirmed, onContinue } = setup();
    await flush();
    expect(screen.queryByText("Show me the offers")).not.toBeInTheDocument();

    await flush(CONFIRM_SHOW_BUTTON_MS);
    fireEvent.click(screen.getByText("Show me the offers"));
    expect(onContinue).toHaveBeenCalledWith("https://up.example/offer?ot=tok");
    expect(onConfirmed).not.toHaveBeenCalled();
  });

  it("continues on its own if the buyer doesn't click", async () => {
    mockFetch(402, { pending: true, fallback_url: "https://up.example/offer?ot=tok" });
    const { onContinue } = setup();
    await flush();
    await flush(CONFIRM_AUTO_CONTINUE_MS);
    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(onContinue).toHaveBeenCalledWith("https://up.example/offer?ot=tok");
  });
});
