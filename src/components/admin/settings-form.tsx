"use client";

import { useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

interface SettingsFormProps {
  webhookUrl: string;
  whopWebhookUrl: string;
  paystackWebhookUrl: string;
  isSuperAdmin: boolean;
}

export function SettingsForm({ webhookUrl, whopWebhookUrl, paystackWebhookUrl }: SettingsFormProps) {
  const [secretKey, setSecretKey] = useState("");
  const [publishableKey, setPublishableKey] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [whopApiKey, setWhopApiKey] = useState("");
  const [whopCompanyId, setWhopCompanyId] = useState("");
  const [whopWebhookSecret, setWhopWebhookSecret] = useState("");
  const [paystackSecretKey, setPaystackSecretKey] = useState("");
  const [paystackPublicKey, setPaystackPublicKey] = useState("");
  const [paystackSplitCode, setPaystackSplitCode] = useState("");
  const [paystackCopied, setPaystackCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [whopCopied, setWhopCopied] = useState(false);

  // Load existing (masked) values
  useEffect(() => {
    fetch("/api/user/settings")
      .then((r) => r.json())
      .then((data) => {
        if (data) {
          setSecretKey(data.stripe_secret_key || "");
          setPublishableKey(data.stripe_publishable_key || "");
          setWebhookSecret(data.stripe_webhook_secret || "");
          setWhopApiKey(data.whop_api_key || "");
          setWhopCompanyId(data.whop_company_id || "");
          setWhopWebhookSecret(data.whop_webhook_secret || "");
          setPaystackSecretKey(data.paystack_secret_key || "");
          setPaystackPublicKey(data.paystack_public_key || "");
          setPaystackSplitCode(data.paystack_split_code || "");
        }
      })
      .catch(() => {});
  }, []);

  const handleSave = async () => {
    setSaving(true);
    setFeedback(null);

    try {
      const res = await fetch("/api/user/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stripe_secret_key: secretKey,
          stripe_publishable_key: publishableKey,
          stripe_webhook_secret: webhookSecret,
          whop_api_key: whopApiKey,
          whop_company_id: whopCompanyId,
          whop_webhook_secret: whopWebhookSecret,
          paystack_secret_key: paystackSecretKey,
          paystack_public_key: paystackPublicKey,
          paystack_split_code: paystackSplitCode,
        }),
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Falha ao salvar");
      }

      const saved = await res.json();
      setSecretKey(saved.stripe_secret_key || "");
      setWebhookSecret(saved.stripe_webhook_secret || "");
      setWhopApiKey(saved.whop_api_key || "");
      setWhopWebhookSecret(saved.whop_webhook_secret || "");
      setPaystackSecretKey(saved.paystack_secret_key || "");
      setFeedback({ type: "success", message: "Configurações salvas!" });
    } catch (err) {
      setFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "Erro ao salvar",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCopyWebhook = async () => {
    await navigator.clipboard.writeText(webhookUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleCopyWhopWebhook = async () => {
    await navigator.clipboard.writeText(whopWebhookUrl);
    setWhopCopied(true);
    setTimeout(() => setWhopCopied(false), 2000);
  };

  return (
    <div className="space-y-6">
      <Card>
        <h2 className="text-base font-semibold mb-4">Chaves Stripe</h2>
        <div className="space-y-4">
          <Input
            label="Chave Secreta (Secret Key)"
            type="password"
            value={secretKey}
            onChange={(e) => setSecretKey(e.target.value)}
            placeholder="sk_live_..."
          />
          <Input
            label="Chave Publicável (Publishable Key)"
            value={publishableKey}
            onChange={(e) => setPublishableKey(e.target.value)}
            placeholder="pk_live_..."
          />
          <Input
            label="Webhook Secret"
            type="password"
            value={webhookSecret}
            onChange={(e) => setWebhookSecret(e.target.value)}
            placeholder="whsec_..."
          />
        </div>
      </Card>

      <Card>
        <h2 className="text-base font-semibold mb-1">URL do Webhook</h2>
        <p className="text-sm text-gray-500 mb-3">
          Configure esta URL no painel da Stripe em{" "}
          <span className="font-medium">Developers → Webhooks → Add endpoint</span>.
          Ative o evento{" "}
          <span className="font-mono text-xs bg-gray-100 px-1 py-0.5 rounded">
            checkout.session.completed
          </span>
          .
        </p>
        <div className="flex items-center gap-2">
          <code className="flex-1 text-xs bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 break-all text-gray-700">
            {webhookUrl}
          </code>
          <button
            onClick={handleCopyWebhook}
            className="shrink-0 text-xs rounded-lg border border-gray-200 px-3 py-2 hover:bg-gray-50 transition-colors"
          >
            {copied ? "Copiado!" : "Copiar"}
          </button>
        </div>
      </Card>

      <Card>
        <h2 className="text-base font-semibold mb-4">Chaves Whop</h2>
        <div className="space-y-4">
          <Input
            label="API Key"
            type="password"
            value={whopApiKey}
            onChange={(e) => setWhopApiKey(e.target.value)}
            placeholder="apik_..."
          />
          <Input
            label="Company ID"
            value={whopCompanyId}
            onChange={(e) => setWhopCompanyId(e.target.value)}
            placeholder="biz_..."
          />
          <Input
            label="Webhook Secret"
            type="password"
            value={whopWebhookSecret}
            onChange={(e) => setWhopWebhookSecret(e.target.value)}
            placeholder="whsec_..."
          />
        </div>
      </Card>

      <Card>
        <h2 className="text-base font-semibold mb-1">URL do Webhook (Whop)</h2>
        <p className="text-sm text-gray-500 mb-3">
          Configure esta URL no dashboard da Whop em{" "}
          <span className="font-medium">Developer → Webhooks → Create Webhook</span>.
          Ative pelo menos o evento{" "}
          <span className="font-mono text-xs bg-gray-100 px-1 py-0.5 rounded">
            payment.succeeded
          </span>
          .
        </p>
        <div className="flex items-center gap-2">
          <code className="flex-1 text-xs bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 break-all text-gray-700">
            {whopWebhookUrl}
          </code>
          <button
            onClick={handleCopyWhopWebhook}
            className="shrink-0 text-xs rounded-lg border border-gray-200 px-3 py-2 hover:bg-gray-50 transition-colors"
          >
            {whopCopied ? "Copiado!" : "Copiar"}
          </button>
        </div>
      </Card>

      <Card>
        <h2 className="text-base font-semibold mb-1">Chaves Paystack</h2>
        <p className="text-sm text-gray-500 mb-4">
          Em{" "}
          <span className="font-medium">Paystack → Settings → API Keys &amp; Webhooks</span>.
          Use as chaves <span className="font-mono text-xs">test</span> para testar e as{" "}
          <span className="font-mono text-xs">live</span> para vender de verdade (as duas do mesmo modo).
        </p>
        <div className="space-y-4">
          <Input
            label="Secret Key"
            type="password"
            value={paystackSecretKey}
            onChange={(e) => setPaystackSecretKey(e.target.value)}
            placeholder="sk_live_..."
          />
          <Input
            label="Public Key"
            value={paystackPublicKey}
            onChange={(e) => setPaystackPublicKey(e.target.value)}
            placeholder="pk_live_..."
          />
          <div>
            <Input
              label="Split code (opcional)"
              value={paystackSplitCode}
              onChange={(e) => setPaystackSplitCode(e.target.value)}
              placeholder="SPL_... ou ACCT_..."
            />
            <p className="mt-1 text-xs text-gray-500">
              Para onde vai o dinheiro. <span className="font-mono">SPL_</span> = split (Paystack → Transaction
              Splits); <span className="font-mono">ACCT_</span> = um subaccount (Paystack → Subaccounts). Vale
              para todos os produtos que usam estas chaves, inclusive os upsells. Cada produto pode ter o seu
              próprio split na página de edição dele.
            </p>
          </div>
        </div>
      </Card>

      <Card>
        <h2 className="text-base font-semibold mb-1">URL do Webhook (Paystack)</h2>
        <p className="text-sm text-gray-500 mb-3">
          Cole esta URL no campo{" "}
          <span className="font-medium">Webhook URL</span> da mesma página (Settings → API Keys
          &amp; Webhooks) e salve. Não precisa escolher eventos: a Paystack envia todos.
        </p>
        <div className="flex items-center gap-2">
          <code className="flex-1 text-xs bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 break-all text-gray-700">
            {paystackWebhookUrl}
          </code>
          <button
            onClick={async () => {
              await navigator.clipboard.writeText(paystackWebhookUrl);
              setPaystackCopied(true);
              setTimeout(() => setPaystackCopied(false), 2000);
            }}
            className="shrink-0 text-xs rounded-lg border border-gray-200 px-3 py-2 hover:bg-gray-50 transition-colors"
          >
            {paystackCopied ? "Copiado!" : "Copiar"}
          </button>
        </div>
      </Card>

      <div className="flex items-center gap-4">
        <Button onClick={handleSave} disabled={saving}>
          {saving ? "Salvando..." : "Salvar"}
        </Button>
        {feedback && (
          <p
            className={`text-sm ${
              feedback.type === "success" ? "text-green-600" : "text-red-600"
            }`}
          >
            {feedback.message}
          </p>
        )}
      </div>
    </div>
  );
}
