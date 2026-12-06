# Checkout em popup: como enviar os dados da página externa

Na sua página externa, o cliente preenche os dados dele (nome, e-mail, telefone e, para produto físico, o endereço) e clica no botão de compra. Abre-se um popup que mostra **apenas o preço do produto e o campo do cartão**. O cliente não digita mais nada além do cartão.

```
Página externa                          Popup (nosso checkout)
──────────────                          ──────────────────────
Cliente preenche nome, e-mail,   ──►    Mostra: foto, nome e preço do produto
telefone (e endereço)                   + formulário do cartão (Stripe/Whop)
Clica em "Comprar"                      Cliente paga
                                 ◄──    Página externa vai para o upsell
                                        ou para a página de obrigado
```

---

## 1. Coloque o script na página (uma vez só)

Cole antes do `</body>` (no Elementor/WordPress: um widget **HTML** ou "código no rodapé"):

```html
<script src="https://SEU-DOMINIO-DO-CHECKOUT/embed.js" defer></script>
```

Troque `SEU-DOMINIO-DO-CHECKOUT` pelo domínio onde o checkout está publicado (o mesmo dos links `/checkout/...`).

O **slug** do produto é a última parte do link do checkout:
`https://SEU-DOMINIO-DO-CHECKOUT/checkout/curso-x` → slug = `curso-x`

---

## 2. Os dados que o checkout espera

### Dados do cliente (obrigatórios em todos os produtos)

| Campo   | Obrigatório | Formato                                                        | Exemplo            |
|---------|-------------|----------------------------------------------------------------|--------------------|
| `name`  | Sim         | Nome completo                                                  | `Maria Silva`      |
| `email` | Sim         | E-mail válido                                                  | `maria@email.com`  |
| `phone` | Sim         | **Com código do país**. É usado na confirmação por WhatsApp.   | `+27821234567`     |

### Endereço (obrigatório só para produtos físicos)

| Campo          | Obrigatório (físico) | Formato                   | Exemplo         |
|----------------|----------------------|---------------------------|-----------------|
| `address_line` | Sim                  | Rua e número              | `12 Long Street`|
| `city`         | Sim                  | Cidade                    | `Cape Town`     |
| `postal_code`  | Sim                  | Código postal / CEP       | `8001`          |
| `country`      | Sim                  | Nome do país, por extenso | `South Africa`  |

Em produtos digitais o endereço é ignorado, então não precisa enviar.

### Opcionais

| Campo      | Para que serve                                                                  | Exemplo  |
|------------|---------------------------------------------------------------------------------|----------|
| `amount`   | Valor a cobrar em produtos de **preço livre**. Obrigatório nesse tipo de produto; mínimo 2.00. | `49.90`  |
| `lang`     | Idioma do popup: `pt`, `en` ou `es`. Se não enviar, usa o idioma do produto.     | `pt`     |
| `currency` | Moeda (`ZAR`, `NAD`, `BWP`, `USD`, `EUR`). Só funciona se o produto tiver preço configurado nessa moeda. Se não enviar, detecta pelo país do visitante. | `ZAR` |

**UTMs:** `utm_source`, `utm_campaign`, `utm_medium`, `utm_content`, `utm_term`, `src` e `sck` são lidos automaticamente da URL da página externa. Não precisa fazer nada.

---

## 3. Três formas de enviar os dados (escolha uma)

### Forma A: formulário (a mais fácil)

Se a página já tem um formulário, basta que os campos tenham os **nomes (`name`) da tabela acima** e que o botão tenha `data-checkout="slug"`:

```html
<form>
  <input name="name"  placeholder="Nome completo" required>
  <input name="email" type="email" placeholder="E-mail" required>
  <input name="phone" placeholder="Telefone com código do país" required>

  <!-- Só para produto físico -->
  <input name="address_line" placeholder="Rua e número" required>
  <input name="city"         placeholder="Cidade" required>
  <input name="postal_code"  placeholder="Código postal" required>
  <input name="country"      placeholder="País" required>

  <button type="submit" data-checkout="curso-x">Pagar agora</button>
</form>
```

Ao clicar, o navegador primeiro valida os campos `required`. Se estiver tudo certo, o popup abre com os dados.

Se o botão estiver **fora** do formulário, aponte para ele com `data-checkout-form`:

```html
<form id="meus-dados"> ... </form>
<button data-checkout="curso-x" data-checkout-form="#meus-dados">Pagar agora</button>
```

### Forma B: atributos no botão

Útil quando os dados já estão na página (por exemplo, vieram de uma etapa anterior):

```html
<button
  data-checkout="curso-x"
  data-name="Maria Silva"
  data-email="maria@email.com"
  data-phone="+27821234567"
  data-address-line="12 Long Street"
  data-city="Cape Town"
  data-postal-code="8001"
  data-country="South Africa"
  data-lang="pt">
  Pagar agora
</button>
```

| Atributo             | Campo          |
|----------------------|----------------|
| `data-name`          | `name`         |
| `data-email`         | `email`        |
| `data-phone`         | `phone`        |
| `data-address-line`  | `address_line` |
| `data-city`          | `city`         |
| `data-postal-code`   | `postal_code`  |
| `data-country`       | `country`      |
| `data-amount`        | `amount`       |
| `data-lang`          | `lang`         |
| `data-currency`      | `currency`     |

Dá para misturar com a Forma A: o que estiver no atributo do botão tem prioridade sobre o campo do formulário.

### Forma C: JavaScript (para desenvolvedores)

```html
<script>
  document.querySelector("#meu-botao").addEventListener("click", function () {
    CheckoutPopup.open("curso-x", {
      buyer: {
        name: "Maria Silva",
        email: "maria@email.com",
        phone: "+27821234567",
      },
      // Só para produto físico:
      shipping: {
        address_line: "12 Long Street",
        city: "Cape Town",
        postal_code: "8001",
        country: "South Africa",
      },
      // Opcionais:
      lang: "pt",
      // amount: "49.90",   // produtos de preço livre
      // currency: "ZAR",
    });
  });
</script>
```

Para fechar o popup pelo código: `CheckoutPopup.close()`.

---

## 4. Depois do pagamento

A página externa (não o popup) é levada automaticamente para:
- o **link de upsell** do produto, se houver; ou
- a **página de obrigado** do checkout.

E-mail de confirmação, WhatsApp, Pixel do Facebook (Purchase) e UTMify continuam funcionando como no checkout normal.

---

## 5. Eventos (opcional)

A página externa pode reagir ao que acontece no popup:

```html
<script>
  window.addEventListener("checkout-popup:success", function (e) {
    // e.detail = { slug, order_id, url }
  });
  window.addEventListener("checkout-popup:error", function (e) {
    // e.detail = { slug, errors: ["buyer.email is required", ...] }
    alert("Confira seus dados e tente novamente.");
  });
  window.addEventListener("checkout-popup:close", function (e) {
    // o cliente fechou o popup sem pagar
  });
</script>
```

---

## 6. Problemas comuns

O script escreve no **console do navegador** (F12 → Console) o motivo exato de qualquer erro, com o prefixo `[CheckoutPopup]`.

| Situação                                             | Causa provável                                                     |
|------------------------------------------------------|--------------------------------------------------------------------|
| Clico e nada acontece                                | Falta nome, e-mail ou telefone, ou o e-mail é inválido. Veja o console. |
| Popup abre com "Não conseguimos carregar seus dados" | Produto físico sem endereço completo, ou preço livre sem `amount`. |
| Popup mostra erro 404                                | Slug errado.                                                       |
| O botão abre a página normal do checkout             | O script `embed.js` não foi carregado na página.                   |

---

## Exemplo completo (produto digital)

```html
<!DOCTYPE html>
<html lang="pt">
<body>
  <h1>Curso X</h1>

  <form>
    <input name="name"  placeholder="Nome completo" required>
    <input name="email" type="email" placeholder="E-mail" required>
    <input name="phone" placeholder="+27 82 123 4567" required>
    <button type="submit" data-checkout="curso-x" data-lang="pt">Quero comprar</button>
  </form>

  <script src="https://SEU-DOMINIO-DO-CHECKOUT/embed.js" defer></script>
</body>
</html>
```
