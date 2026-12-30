# Integração do checkout em popup (Paystack) no site

> **Para a IA/desenvolvedor que está construindo o site.** Este documento explica como colocar, numa página do site, um botão que abre o checkout em popup de um produto configurado com a Paystack. Siga exatamente; não é preciso nenhum backend do lado do site.

---

## 0. Preencha antes de começar

| O quê | Valor |
|---|---|
| Domínio do checkout | `https://SEU-DOMINIO-DO-CHECKOUT` (o mesmo dos links `/checkout/...`) |
| Slug do produto | `SLUG-DO-PRODUTO`, a última parte do link do checkout. Ex.: em `https://SEU-DOMINIO-DO-CHECKOUT/checkout/portable-air-conditioner` o slug é `portable-air-conditioner` |
| Tipo do produto | Digital **ou** físico. Se for físico, o endereço é obrigatório (seção 3) |

Em todo o código abaixo, troque `SEU-DOMINIO-DO-CHECKOUT` e `SLUG-DO-PRODUTO` pelos valores reais.

---

## 1. Como funciona

```
Site (sua página)                          Popup (checkout, outro domínio)
──────────────────                         ───────────────────────────────
Visitante digita o e-mail          ──►     Mostra produto + preço
Clica no botão de compra                   Abre o pagamento da Paystack
                                           Cliente paga e vê "verifying your purchase"
Site é levado para o upsell        ◄──     (ou para a página de obrigado)
```

- O **pagamento inteiro** acontece no popup. A Paystack roda dentro dele.
- O site **não** coleta cartão, **não** carrega a biblioteca da Paystack, **não** chama API nenhuma e **não** precisa de chave nenhuma.
- Depois do pagamento, o popup manda a **página do site** para o link de upsell configurado no produto, ou para a página de obrigado. O site não precisa tratar isso.

---

## 2. Passo 1: carregar o script (uma vez por página)

Coloque antes do `</body>`:

```html
<script src="https://SEU-DOMINIO-DO-CHECKOUT/embed.js" defer></script>
```

- Em WordPress/Elementor: widget **HTML** ou área de "código no rodapé". Não cole dentro de um bloco de texto, porque alguns editores apagam `<script>`.
- Em React/Next.js/Vue: carregue o script uma vez no layout. No Next.js, use `<Script src="..." strategy="afterInteractive" />`. Depois use a Forma C (seção 4).
- **Se o site tiver Content-Security-Policy (CSP)**, libere o domínio do checkout em `script-src` e em `frame-src`. Os domínios da Paystack não precisam ser liberados, porque ela roda dentro do popup.

---

## 3. Dados que o checkout aceita

### Cliente

| Campo | Obrigatório | Observação |
|---|---|---|
| `email` | **Sim** | A Paystack exige e-mail para cobrar. Precisa ser válido. |
| `name` | Não | Opcional. Se enviado, aparece nos e-mails de confirmação. |
| `phone` | Não | Opcional. Formato internacional (`+27821234567`). Sem ele não há confirmação por WhatsApp. |

**Não marque nome nem telefone como obrigatórios** e não crie esses campos se o dono do site não quiser coletá-los. Só o e-mail é necessário.

### Endereço (somente produto físico; todos obrigatórios nesse caso)

| Campo | Exemplo |
|---|---|
| `address_line` | `12 Long Street` |
| `city` | `Cape Town` |
| `postal_code` | `8001` |
| `country` | `South Africa` |

Para produto digital, não envie endereço.

### Opcionais

| Campo | Para que serve |
|---|---|
| `lang` | Idioma do popup: `en`, `pt` ou `es`. Se omitido, usa o idioma do produto. |
| `currency` | **Não use** com Paystack, a não ser que saiba que a conta aceita a moeda. Deixe o checkout decidir (o produto está em ZAR). |
| `amount` | Somente produtos de "preço livre". Valor em unidades normais, ex. `49.90`. |

As UTMs da URL da página (`utm_source`, `utm_campaign`, `utm_medium`, `utm_content`, `utm_term`, `src`, `sck`) são enviadas automaticamente. Não faça nada com elas.

---

## 4. Passo 2: o botão (escolha UMA forma)

### Forma A: formulário HTML (recomendada para sites comuns)

Os atributos `name` dos campos **precisam** ser exatamente os da seção 3. O botão leva `data-checkout="SLUG-DO-PRODUTO"`.

**Produto digital, só e-mail:**

```html
<form>
  <input name="email" type="email" placeholder="Your email" required>
  <button type="submit" data-checkout="SLUG-DO-PRODUTO" data-lang="en">Buy now</button>
</form>
```

**Produto físico (e-mail + endereço):**

```html
<form>
  <input name="email"        type="email" placeholder="Your email" required>
  <input name="address_line" placeholder="Street and number" required>
  <input name="city"         placeholder="City" required>
  <input name="postal_code"  placeholder="Postal code" required>
  <input name="country"      placeholder="Country" value="South Africa" required>
  <button type="submit" data-checkout="SLUG-DO-PRODUTO" data-lang="en">Buy now</button>
</form>
```

Opcionalmente, acrescente `<input name="name">` e `<input name="phone" type="tel">` **sem** `required`.

Ao clicar, o navegador valida os campos `required` e, se estiverem certos, o popup abre. O formulário **não** é enviado para lugar nenhum, porque o script intercepta o clique.

Se o botão ficar **fora** do `<form>`, ligue os dois assim:

```html
<form id="buyer-data"> ... </form>
<button data-checkout="SLUG-DO-PRODUTO" data-checkout-form="#buyer-data">Buy now</button>
```

### Forma B: dados direto no botão

Para quando o e-mail já é conhecido (ex.: veio de uma etapa anterior):

```html
<button data-checkout="SLUG-DO-PRODUTO" data-email="maria@email.com" data-lang="en">Buy now</button>
```

Atributos aceitos: `data-email`, `data-name`, `data-phone`, `data-address-line`, `data-city`, `data-postal-code`, `data-country`, `data-amount`, `data-lang`. Um atributo do botão tem prioridade sobre o campo do formulário.

### Forma C: JavaScript (React, Vue, páginas com lógica própria)

```js
// Depois que embed.js carregou, existe window.CheckoutPopup
window.CheckoutPopup.open("SLUG-DO-PRODUTO", {
  buyer: { email: "maria@email.com" },  // name e phone são opcionais
  // shipping: { address_line, city, postal_code, country },  // só produto físico
  lang: "en",
});

// Fechar pelo código, se precisar:
window.CheckoutPopup.close();
```

Exemplo React:

```jsx
function BuyButton({ email }) {
  return (
    <button
      onClick={() => window.CheckoutPopup?.open("SLUG-DO-PRODUTO", { buyer: { email }, lang: "en" })}
      disabled={!email}
    >
      Buy now
    </button>
  );
}
```

Não crie o `<iframe>` manualmente e não abra `/checkout/...` em nova aba. O `embed.js` cuida do popup, da altura e da comunicação.

---

## 5. Eventos (opcional)

```js
window.addEventListener("checkout-popup:success", (e) => {
  // e.detail = { slug, order_id, url }. Logo em seguida a página é redirecionada para e.detail.url
});
window.addEventListener("checkout-popup:error", (e) => {
  // e.detail = { slug, errors: ["buyer.email is required", ...] }
  alert("Please check your email and try again.");
});
window.addEventListener("checkout-popup:close", () => {
  // cliente fechou o popup sem pagar
});
```

---

## 6. Depois do pagamento

- Dentro do popup, o cliente vê **"Almost there! We're verifying your purchase…"** enquanto a Paystack confirma.
- Confirmado, a **página do site** vai para o **link de upsell** configurado no produto. Se não houver, vai para a página de obrigado do checkout.
- Se a confirmação demorar, aparece um botão para seguir às ofertas e, após uns segundos, ele segue sozinho.
- A URL do upsell recebe `?ot=...`, que permite comprar a oferta em 1 clique. Se a página de upsell for feita neste site, ela precisa do script `upsell.js` (há um guia separado: `UPSELL.md`). **Não remova o parâmetro `ot` da URL.**

---

## 7. Testar

1. O dono do site configura a chave de **teste** da Paystack (`sk_test_...`) no painel do checkout.
2. Na página do site, preencha o e-mail e clique no botão.
3. No popup, pague com o cartão de teste da Paystack: `4084 0840 8408 4081`, CVV `408`, validade futura qualquer, PIN `0000`, OTP `123456`.
4. A página deve ir para o upsell (ou obrigado), e o pedido aparece como **paid** no admin.

---

## 8. Problemas comuns

Abra o **Console** do navegador (F12). O script escreve o motivo exato com o prefixo `[CheckoutPopup]`. Dentro do popup, o erro de pagamento aparece como `Payment failed: <motivo>`.

| Sintoma | Causa | Correção |
|---|---|---|
| Clico e nada acontece | E-mail vazio/inválido, ou `embed.js` não carregou | Veja o Console; confira o `<script>` da seção 2 |
| Abre a página normal do checkout em vez do popup | `embed.js` não carregou (bloqueado pelo editor ou pela CSP) | Seção 2 |
| Popup não aparece / fica em branco | CSP do site bloqueando `frame-src` | Libere o domínio do checkout em `frame-src` |
| Popup mostra 404 | Slug errado | Copie o slug do link do checkout |
| "Não conseguimos carregar seus dados" | Produto físico sem endereço completo, ou preço livre sem `amount` | Envie os campos que faltam |
| "Payment failed. Please try again." | Configuração da Paystack no painel do checkout (chave, moeda ou split) | Não é problema do site. Passe o texto após `Payment failed:` ao dono do checkout |

---

## Resumo para quem implementa

1. Um `<script src="https://SEU-DOMINIO-DO-CHECKOUT/embed.js" defer>` por página.
2. Um botão com `data-checkout="SLUG-DO-PRODUTO"` dentro de um `<form>` com `<input name="email" type="email" required>`, mais os campos de endereço se o produto for físico.
3. Mais nada: sem backend, sem chaves, sem biblioteca da Paystack no site.
