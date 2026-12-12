# Upsell one click: guia da página de ofertas

Depois de pagar na página principal, o cliente vai para a sua página de ofertas. Lá, ao clicar em "Quero", ele **compra a oferta sem digitar nada**: o cartão é cobrado de novo, e nome, e-mail, telefone e endereço são reaproveitados da primeira compra.

```
Página principal          Página de ofertas (sua)              Próxima página
────────────────          ───────────────────────              ──────────────
Cliente paga       ──►    Clica em "Quero – R99"         ──►   Outra oferta ou
(cartão + dados)          Cobrado na hora, sem digitar         página de obrigado
```

---

## O que muda em cada página

| Página | O que fazer |
|---|---|
| **Página principal** | **Nada.** Continua como está. |
| **Admin do produto principal** | No campo de **Upsell URL**, colocar o endereço da sua página de ofertas (passo 1). |
| **Página de ofertas** | Colar o script e marcar os botões (passos 3 a 5). |

---

## Passo 1: apontar o produto principal para a página de ofertas

No admin, abra o produto principal e preencha **Upsell URL** com o endereço da página de ofertas, por exemplo:

```
https://minhas-ofertas.vercel.app/ofertas
```

Depois do pagamento, a plataforma leva o cliente para esse endereço **com uma "pulseira" no final do link**:

```
https://minhas-ofertas.vercel.app/ofertas?ot=a8f3k2...
```

A pulseira (`ot`) identifica o cliente por **1 hora**. Ela não mostra nenhum dado dele e só funciona para ofertas da sua conta.

> **Importante:** a página de ofertas precisa abrir **com o `?ot=...` no link**. Não use encurtador de link nem redirecionamento no meio do caminho, porque eles podem apagar o final do link.

---

## Passo 2: cadastrar cada oferta como produto

Cada oferta da página precisa existir como **produto** no admin:
- nome, preço, tipo (digital ou físico);
- **Provedor de Pagamento: Paystack** (obrigatório para o one click);
- usando **a mesma conta Paystack** do produto principal (a mesma chave). O cartão salvo só pode ser cobrado pela conta que o recebeu.
- **Split code** (opcional): se o dinheiro da oferta vai para um subaccount, preencha o split code no produto da oferta (em Provedor de Pagamento). O upsell é dividido com o split **da oferta**, que pode ser diferente do produto principal.

O **slug** do produto é o que vai no botão (passo 4).

---

## Passo 3: colar o script na página de ofertas (uma vez só)

Antes do `</body>` (no Elementor/WordPress: um widget **HTML** ou "código no rodapé"):

```html
<script src="https://paysaonline.com/upsell.js" defer></script>
```

---

## Passo 4: marcar o botão de cada oferta

Coloque `data-upsell="slug-da-oferta"` no botão:

```html
<button data-upsell="garantia-extra">Sim, quero a garantia por R99</button>
```

**Escreva o valor no texto do botão.** O cliente precisa saber que vai ser cobrado ao clicar.

### Para onde o cliente vai depois de comprar

A plataforma escolhe nesta ordem:
1. o endereço em `data-next` no botão, se houver:
   ```html
   <button data-upsell="garantia-extra" data-next="https://minhas-ofertas.vercel.app/oferta-2">
     Sim, quero por R99
   </button>
   ```
2. senão, o **Upsell URL** configurado **no produto da oferta**, no admin;
3. senão, a página de obrigado do checkout.

A pulseira vai junto automaticamente, então a próxima página de ofertas também é one click.

### Opcionais no botão

| Atributo | Para que serve | Exemplo |
|---|---|---|
| `data-next` | Próxima página depois de comprar | `https://.../obrigado` |
| `data-loading-text` | Texto enquanto cobra | `Processando...` |
| `data-lang` | Idioma das mensagens de erro (`pt`, `en`, `es`) | `pt` |

---

## Passo 5: botão de recusa

No link "Não, obrigado", coloque `data-upsell-decline`. O link vai para onde você quiser (`href`), e a pulseira vai junto:

```html
<a href="https://minhas-ofertas.vercel.app/oferta-2" data-upsell-decline>
  Não, obrigado
</a>
```

---

## O que acontece quando o cliente clica

1. O botão mostra "Processando..." e fica bloqueado. Clicar duas vezes **não cobra duas vezes**.
2. **Na maioria dos casos:** o cartão é cobrado na hora e o cliente vai para a próxima página.
3. **Se a cobrança automática não for possível**, abre o **popup da Paystack com o valor e o e-mail já preenchidos**, e o cliente só confirma o pagamento. Isso acontece quando:
   - na primeira compra ele pagou com algo que não é cartão (EFT, Capitec Pay...);
   - o banco pediu uma confirmação;
   - a oferta está em outra conta Paystack.
4. O cliente recebe e-mail e WhatsApp de confirmação da oferta, e a venda aparece no admin como um pedido novo, ligado à primeira compra.
5. O Pixel do Facebook (Purchase) e a UTMify recebem a venda da oferta.

Cada oferta só pode ser comprada **uma vez** por compra principal.

---

## Exemplo completo

```html
<!DOCTYPE html>
<html lang="pt">
<body>
  <h1>Espere! Oferta especial para você</h1>
  <p>Garantia estendida de 2 anos para o seu ar-condicionado.</p>

  <button data-upsell="garantia-extra"
          data-next="https://minhas-ofertas.vercel.app/oferta-2">
    Sim, adicionar a garantia por R99
  </button>

  <a href="https://minhas-ofertas.vercel.app/oferta-2" data-upsell-decline>
    Não, obrigado
  </a>

  <script src="https://paysaonline.com/upsell.js" defer></script>
</body>
</html>
```

---

## Eventos (opcional, para desenvolvedores)

```html
<script>
  window.addEventListener("upsell:success", function (e) {
    // e.detail = { offer, order_id, status }
  });
  window.addEventListener("upsell:error", function (e) {
    // e.detail = { offer, code, message }
  });
  window.addEventListener("upsell:declined", function () {});
</script>
```

Também dá para comprar pelo código: `CheckoutUpsell.accept("garantia-extra", { next: "https://..." })`.

---

## Problemas comuns

O script escreve o motivo no **console do navegador** (F12 → Console), com o prefixo `[CheckoutUpsell]`. A mensagem para o cliente aparece logo abaixo do botão.

| Situação | Causa provável |
|---|---|
| "Não encontramos sua compra anterior" | A página abriu **sem `?ot=` no link**. Confira o Upsell URL do produto principal e se não há redirecionamento apagando o final do link. |
| "Esta oferta expirou" | Passou mais de 1 hora desde a compra. |
| Erro `offer_not_paystack` no console | O produto da oferta não está com Paystack como provedor. |
| Erro `offer_not_allowed` | O slug é de um produto de outra conta. |
| Erro `offer_not_found` | Slug errado no `data-upsell`. |
| Sempre abre o popup em vez de cobrar direto | O cliente pagou a primeira compra sem cartão, ou a oferta está em outra conta Paystack. |
| Nada acontece ao clicar | O script `upsell.js` não foi carregado na página. |

---

## Teste antes de vender

1. Use a chave **`sk_test_`** da Paystack no produto principal e nas ofertas.
2. Compre o produto principal com um [cartão de teste da Paystack](https://paystack.com/docs/payments/test-payments/).
3. Na página de ofertas, clique em uma oferta. Ela deve ser cobrada sem pedir nada.
4. No admin, confira o pedido novo da oferta, marcado como pago.
