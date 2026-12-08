// Regras puras do webhook do Mercado Pago (ADR 0011): extração da
// notificação, fim do trial e leitura da cobrança autorizada. Sem rede,
// sem segredo — testável em Node. O webhook (Deno) só aplica o que estas
// funções extraem, depois de verificar a x-signature; o estado aplicado
// vem sempre do GET /preapproval (ou /authorized_payments) relido na API.
//
// Formatos conferidos em 08/12/2026 (documentação do Mercado Pago + guia
// independente sobre assinaturas): o webhook do painel envia o corpo
// moderno {type, data:{id}} por POST, sem query; o IPN legado usa query
// ?id=&topic= (ou ?data.id=&type=). Tópico do ciclo de vida:
// `subscription_preapproval`; cada cobrança do ciclo:
// `subscription_authorized_payment` (data.id é a cobrança autorizada,
// não o preapproval — resolve-se por GET /authorized_payments/{id}).

// Extrai tópico e id de uma notificação, no formato moderno ou no legado.
// O corpo é só lido para montar a verificação: nada é aplicado a partir
// dele — o estado vem da API relida. JSON inválido não quebra: vale só a query.
export const extractMpNotification = ({ url = '', bodyText = '' } = {}) => {
  let query = null;
  try { query = new URL(url).searchParams; } catch { query = new URLSearchParams(); }
  let body = null;
  if (typeof bodyText === 'string' && bodyText.trim()) {
    try { body = JSON.parse(bodyText); } catch { body = null; }
  }
  const bodyObj = body && typeof body === 'object' ? body : {};
  const topic = String(query.get('topic') || query.get('type') || bodyObj.type || bodyObj.topic || '');
  // Moderno: {type, data:{id}}. Legado (IPN): query ?id= ou ?data.id=.
  // Corpo legado {topic, resource}: resource é a URL do recurso; o id é o último segmento.
  let notificationId = String(query.get('id') || query.get('data.id') || bodyObj.data?.id || '');
  if (!notificationId && typeof bodyObj.resource === 'string') {
    const tail = bodyObj.resource.split('/').filter(Boolean).pop() || '';
    notificationId = tail.split('?')[0];
  }
  return { topic, notificationId };
};

// Fim do trial de um preapproval: a primeira cobrança adiada
// (auto_recurring.start_date, que o checkout grava no fim do trial).
// Só vale quando é data futura válida — sem ela, não dá para afirmar
// que há trial. NÃO PROVADO que o Mercado Pago devolve start_date no
// GET /preapproval; o teste real de R$ 1,00 confirma.
export const mpTrialEndFrom = (preapproval, nowMs = Date.now()) => {
  const start = preapproval?.auto_recurring?.start_date ? Date.parse(String(preapproval.auto_recurring.start_date)) : NaN;
  if (Number.isFinite(start) && start > nowMs) return new Date(start).toISOString();
  return null;
};

// Cobrança autorizada (GET /authorized_payments/{id}, a "invoice" do ciclo):
// traz `preapproval_id` (a assinatura que gerou a cobrança) e o resultado
// em `payment.status` (approved/rejected/pending). Em algumas contas o
// status confirmado vem no nível superior — aceitar os dois (não provado
// qual forma chega; o teste real confirma).
export const mpPreapprovalIdFromInvoice = invoice => {
  const id = invoice?.preapproval_id;
  return typeof id === 'string' && id ? id : null;
};

export const mpAuthorizedPaymentApproved = invoice => {
  const nested = String(invoice?.payment?.status || '').toLowerCase();
  const top = String(invoice?.status || '').toLowerCase();
  return nested === 'approved' || top === 'approved';
};
