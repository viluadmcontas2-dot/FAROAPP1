// Landing de venda (fora do app instalado): promessa, preço e "Começar teste grátis de 2 dias". Os passos de instalar só aparecem
// depois de uma assinatura ativa ou em teste. Sem atalho de produção: o modo instalado é decidido em boot.js.
import React from 'react';
import { themeOf } from './theme.js';
import { InstallGate } from './install-gate.js';
import { AuthForm } from './landing-auth.js';

const h = React.createElement;
// 'authorized' é o estado cru do Mercado Pago; o webhook grava 'active', mas a
// coluna aceita o valor cru — acesso vale do mesmo jeito.
const ACCESS = ['active', 'trialing', 'authorized'];
const sleep = (ms, set) => new Promise(ok => { set(setTimeout(ok, ms)); });

export class Landing extends React.Component {
  constructor(props) {
    super(props);
    const q = new URLSearchParams(props.search || '');
    this.flow = q.get('faro_cobranca'); // 'retorno' | 'cancelada' | null
    this.state = {
      user: null, sub: null, phase: 'home', mode: 'criar', intent: 'subscribe', email: '', password: '', busy: false, msg: null,
      notice: this.flow === 'cancelada' ? 'Pagamento cancelado. Você pode tentar de novo.' : null,
    };
    this.run = 0; this.dead = false;
  }
  get billing() { return !!this.props.backend.billingEnabled; }
  componentDidMount() {
    const { backend } = this.props;
    if (!this.billing) return;
    this.off = backend.onAuthChange(() => this.onAuth());
    this.ready = backend.restore().catch(() => null).then(() => {
      if (this.dead) return;
      const user = backend.getUser();
      this.setState({ user });
      if (this.flow === 'retorno') {
        if (user) this.verify();
        else this.setState({ phase: 'auth', mode: 'entrar', intent: 'login', msg: { ok: true, text: 'Entre na sua conta para confirmar a assinatura.' } });
      } else if (user) this.peek(user);
    });
  }
  componentWillUnmount() { this.dead = true; this.run += 1; clearTimeout(this.timer); if (this.off) this.off(); }

  // a conta mudou: nada da anterior fica na tela
  onAuth() {
    if (this.dead) return;
    const user = this.props.backend.getUser();
    if ((user && user.id) === (this.state.user && this.state.user.id)) return;
    this.run += 1;
    this.setState({ user, sub: null, password: '', msg: null, notice: null, busy: false, phase: this.state.phase === 'auth' ? 'auth' : 'home' });
  }
  hasAccess(user = this.state.user, sub = this.state.sub) { return !!(user && sub && sub.uid === user.id && ACCESS.includes(sub.status)); }
  async load(user) { const s = await this.props.backend.fetchSubscription(); return { ...s, uid: user.id }; }

  async peek(user) { // quem já assina e abre a landing vê o instalar
    const my = ++this.run;
    try { const sub = await this.load(user); if (this.dead || my !== this.run) return; this.setState({ sub, phase: this.hasAccess(user, sub) ? 'active' : 'home' }); } catch { /* segue na landing */ }
  }
  async verify() {
    const my = ++this.run, user = this.props.backend.getUser();
    const { every: pollEvery = 1500, total: pollTotal = 20000 } = this.props.poll || {};
    this.setState({ phase: 'verifying', msg: null });
    const end = Date.now() + pollTotal;
    for (;;) {
      try {
        const sub = await this.load(user);
        if (this.dead || my !== this.run) return;
        this.setState({ sub });
        if (this.hasAccess(user, sub)) { this.setState({ phase: 'active' }); return; }
      } catch { if (this.dead || my !== this.run) return; }
      if (Date.now() >= end) { this.setState({ phase: 'pending' }); return; }
      await sleep(pollEvery, t => { this.timer = t; });
      if (this.dead || my !== this.run) return;
    }
  }

  subscribe = async () => {
    if (!this.billing || this.state.busy) return;
    await this.ready;
    const user = this.props.backend.getUser();
    if (!user) { this.setState({ phase: 'auth', mode: 'criar', intent: 'subscribe', msg: null, notice: null }); return; }
    await this.checkout(user);
  };
  async checkout(user) {
    const my = this.run;
    this.setState({ busy: true, msg: null, notice: null });
    try {
      const sub = await this.load(user); // quem já assina não paga de novo
      if (this.dead || my !== this.run) return;
      if (this.hasAccess(user, sub)) { this.setState({ sub, phase: 'active', busy: false }); return; }
      await this.props.backend.startCheckout();
      if (!this.dead) this.setState({ busy: false });
    } catch (err) {
      if (!this.dead && my === this.run) this.setState({ busy: false, phase: 'home', msg: { ok: false, text: (err && err.message) || 'Não deu para abrir a assinatura. Tente de novo.' } });
    }
  }
  goLogin = () => this.setState({ phase: 'auth', mode: 'entrar', intent: 'login', msg: null, notice: null });
  back = () => this.setState({ phase: 'home', msg: null, password: '' });
  switchMode = () => this.setState(s => ({ mode: s.mode === 'criar' ? 'entrar' : 'criar', msg: null, password: '' }));
  set = key => e => this.setState({ [key]: e.target.value, msg: null });
  signOut = async () => { try { await this.props.backend.signOut(); } catch { /* segue */ } this.run += 1; this.setState({ user: null, sub: null, phase: 'home', msg: null, notice: null, password: '' }); };
  submit = async e => {
    if (e && e.preventDefault) e.preventDefault();
    const { backend } = this.props, { mode, email, password, intent, busy } = this.state;
    if (busy) return;
    this.setState({ busy: true, msg: null });
    try {
      if (mode === 'criar') {
        await backend.signUp({ email, password });
        this.setState({ busy: false, mode: 'entrar', password: '', msg: { ok: true, text: `Enviamos um link para ${String(email).trim().toLowerCase()}. Abra o e-mail para confirmar e depois toque em Entrar e continuar.` } });
        return;
      }
      await backend.signIn({ email, password });
    } catch (err) { this.setState({ busy: false, msg: { ok: false, text: (err && err.message) || 'Não deu certo. Tente de novo.' } }); return; }
    const user = backend.getUser();
    this.setState({ user, password: '', busy: false });
    try {
      const sub = await this.load(user);
      if (this.hasAccess(user, sub)) { this.setState({ sub, phase: 'active' }); return; }
      this.setState({ sub });
    } catch (err) { this.setState({ phase: 'home', msg: { ok: false, text: (err && err.message) || 'Não deu para conferir a assinatura. Tente de novo.' } }); return; }
    if (intent === 'subscribe') await this.checkout(user);
    else this.setState({ phase: 'home', notice: 'Você entrou. Falta assinar para instalar o Faro.' });
  };

  render() {
    const { info, prompt } = this.props, s = this.state;
    const t = themeOf(this.props.theme || 'noturno');
    if (s.phase === 'active' && this.hasAccess()) return h(InstallGate, { info, prompt, theme: this.props.theme, badge: 'Assinatura ativa', share: true, onSwitch: this.signOut });
    const btn = { height: 60, borderRadius: 30, border: 'none', background: t.gold, color: t.goldInk, fontSize: 16, fontWeight: 800, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'inherit', width: '100%' };
    const ghost = { ...btn, height: 52, background: 'transparent', color: '#fff', border: '1px solid rgba(255,255,255,.3)' };
    const off = !this.billing;
    const note = (m, role) => h('p', { role, style: { margin: '0 0 14px', fontSize: 14, fontWeight: 700, lineHeight: 1.4, color: m.ok === false ? '#FFB4A8' : t.gold } }, m.text);
    let body;
    if (s.phase === 'verifying') body = [h('h1', { key: 'h', style: H1 }, 'Confirmando sua assinatura'), h('p', { key: 'p', role: 'status', style: P }, 'Isso leva alguns segundos. Não feche esta tela.')];
    else if (s.phase === 'pending') body = [h('h1', { key: 'h', style: H1 }, 'Quase lá'), h('p', { key: 'p', role: 'status', style: P }, 'Ainda não recebemos a confirmação do pagamento. Toque em Verificar de novo.'),
      h('div', { key: 'b', style: { height: 24 } }), h('button', { key: 'v', onClick: () => this.verify(), style: btn }, 'Verificar de novo')];
    else if (s.phase === 'auth') body = [
      h('h1', { key: 'h', style: { ...H1, fontSize: 30 } }, s.mode === 'criar' ? 'Crie sua conta' : 'Entre na sua conta'),
      h('div', { key: 'm', style: { height: 14 } }),
      s.msg ? h('div', { key: 'n' }, note(s.msg, s.msg.ok ? 'status' : 'alert')) : null,
      h(AuthForm, { key: 'f', t, mode: s.mode, state: s, set: this.set, busy: s.busy, submit: this.submit, labels: { primary: btn } }),
      h('div', { key: 's', style: { display: 'flex', gap: 10, marginTop: 12 } },
        h('button', { type: 'button', onClick: this.switchMode, style: { ...ghost, height: 48 } }, s.mode === 'criar' ? 'Já tenho conta' : 'Criar conta nova'),
        h('button', { type: 'button', onClick: this.back, style: { ...ghost, height: 48 } }, 'Voltar'))];
    else body = [
      h('h1', { key: 'h', style: H1 }, 'Rodou o dia todo. Quanto sobrou de verdade?'),
      h('p', { key: 'p', style: P }, 'O Faro tira gasolina, manutenção e contas do que entrou e mostra seu lucro real por dia — em segundos, sem planilha.'),
      h('div', { key: 'val', style: { display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 8, marginTop: 18 } },
        h('div', { key: 'v1', style: CHIP }, 'Anote em segundos'),
        h('div', { key: 'v2', style: CHIP }, 'Desconta o carro'),
        h('div', { key: 'v3', style: CHIP }, 'Meta do dia pronta')),
      h('div', { key: 'sp', style: { height: 22 } }),
      s.notice ? h('p', { key: 'no', role: 'status', style: { margin: '0 0 14px', fontSize: 14, fontWeight: 700, color: t.gold } }, s.notice) : null,
      s.msg ? h('div', { key: 'er' }, note(s.msg, s.msg.ok ? 'status' : 'alert')) : null,
      off ? h('button', { key: 'a', disabled: true, 'aria-disabled': true, style: { ...btn, opacity: 0.6, cursor: 'default' } }, 'A assinatura abre em breve')
        : h('button', { key: 'a', onClick: this.subscribe, disabled: s.busy, style: btn }, 'Começar teste grátis de 2 dias'),
      h('p', { key: 'pr', style: { margin: '12px 0 0', textAlign: 'center', fontSize: 14, fontWeight: 700, opacity: 0.85 } }, '2 dias grátis, sem cartão. Depois R$ 22,99/mês.'),
      off || s.user ? null : h('button', { key: 'l', onClick: this.goLogin, style: { ...ghost, marginTop: 10 } }, 'Já tenho conta'),
      h('h2', { key: 'h2a', style: H2 }, 'Como funciona'),
      h('div', { key: 'steps', style: { display: 'flex', flexDirection: 'column', gap: 10 } },
        h('div', { key: 's1', style: CARD }, h('span', { style: { ...STEPN, background: t.gold, color: t.goldInk } }, '1'), h('div', { style: { flex: 1 } }, h('div', { style: { fontWeight: 800, fontSize: 15 } }, 'Anote o que entrou e saiu'), h('div', { style: { fontSize: 14, opacity: 0.82, lineHeight: 1.45 } }, 'Corrida, gorjeta, gasto do dia — tudo em segundos.'))),
        h('div', { key: 's2', style: CARD }, h('span', { style: { ...STEPN, background: t.gold, color: t.goldInk } }, '2'), h('div', { style: { flex: 1 } }, h('div', { style: { fontWeight: 800, fontSize: 15 } }, 'O Faro desconta o carro'), h('div', { style: { fontSize: 14, opacity: 0.82, lineHeight: 1.45 } }, 'Gasolina, manutenção e contas entram no cálculo sozinhas.'))),
        h('div', { key: 's3', style: CARD }, h('span', { style: { ...STEPN, background: t.gold, color: t.goldInk } }, '3'), h('div', { style: { flex: 1 } }, h('div', { style: { fontWeight: 800, fontSize: 15 } }, 'Veja o lucro real do dia'), h('div', { style: { fontSize: 14, opacity: 0.82, lineHeight: 1.45 } }, 'Quanto sobrou de verdade — e a meta para fechar o dia no azul.')))),
      h('h2', { key: 'h2b', style: H2 }, 'O que você recebe'),
      h('div', { key: 'get', style: { display: 'flex', flexDirection: 'column', gap: 10 } },
        ...['Lucro real por dia, semana e mês', 'Meta diária de lucro por dia de pista', 'Ganhos separados por aplicativo', 'Contas e boletos dentro do cálculo', 'De cada R$ 100, quanto é lucro'].map((x, i) => h('div', { key: 'g' + i, style: { display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 15, fontWeight: 600, lineHeight: 1.45 } }, h('span', { style: { color: t.gold, fontWeight: 800 } }, '✓'), h('span', null, x)))),
      h('div', { key: 'price', style: { marginTop: 6, borderRadius: 24, padding: 20, background: t.goldSoft, border: '1px solid rgba(233,176,75,.35)', display: 'flex', flexDirection: 'column', gap: 4 } },
        h('span', { style: { fontSize: 14, fontWeight: 800 } }, '2 dias grátis, sem cartão'),
        h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 6 } }, h('span', { style: { fontFamily: "'Bricolage Grotesque'", fontSize: 34, fontWeight: 700 } }, 'R$ 22,99'), h('span', { style: { fontSize: 15, fontWeight: 700, opacity: 0.75 } }, '/mês')),
        h('span', { style: { fontSize: 14, lineHeight: 1.45, opacity: 0.85 } }, 'Pague com Pix ou cartão. Cancele quando quiser.')),
      h('h2', { key: 'h2c', style: H2 }, 'Perguntas frequentes'),
      h('div', { key: 'faq', style: { display: 'flex', flexDirection: 'column', gap: 12 } },
        h('div', { key: 'f1' }, h('div', { style: { fontWeight: 800, fontSize: 15 } }, 'Posso cancelar quando quiser?'), h('div', { style: { fontSize: 14, lineHeight: 1.5, opacity: 0.82, marginTop: 2 } }, 'Sim. Você cancela quando quiser e continua usando até o fim do mês pago.')),
        h('div', { key: 'f2' }, h('div', { style: { fontWeight: 800, fontSize: 15 } }, 'E se eu não gostar?'), h('div', { style: { fontSize: 14, lineHeight: 1.5, opacity: 0.82, marginTop: 2 } }, 'Você tem 7 dias após a cobrança para pedir reembolso total, pelo WhatsApp.')),
        h('div', { key: 'f3' }, h('div', { style: { fontWeight: 800, fontSize: 15 } }, 'Como eu pago?'), h('div', { style: { fontSize: 14, lineHeight: 1.5, opacity: 0.82, marginTop: 2 } }, 'Com Pix, no débito automático, ou cartão de crédito, pelo Mercado Pago. O teste grátis não pede cartão.'))),
      off ? null : h('button', { key: 'a2', onClick: this.subscribe, disabled: s.busy, style: { ...btn, marginTop: 6 } }, 'Começar teste grátis de 2 dias'),
      h('p', { key: 'fin', style: { margin: '12px 0 0', textAlign: 'center', fontSize: 14, opacity: 0.75 } }, 'Sem compromisso. Cancele quando quiser.'),
      s.user ? h('div', { key: 'u', style: { marginTop: 14, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, fontSize: 14 } },
        h('span', { style: { opacity: 0.8, overflowWrap: 'anywhere' } }, s.user.email), h('button', { onClick: this.signOut, style: { ...ghost, width: 'auto', height: 44, padding: '0 16px', fontSize: 14 } }, 'Trocar de conta')) : null];
    return h('main', { 'aria-label': 'Faro', style: { position: 'fixed', inset: 0, background: t.bg, color: t.ink, fontFamily: "'Manrope',system-ui,sans-serif", WebkitFontSmoothing: 'antialiased', overflowY: 'auto' } },
      h('div', { style: { minHeight: '100%', maxWidth: 560, margin: '0 auto', display: 'flex', flexDirection: 'column', background: t.heroBg, color: '#fff', padding: 'calc(env(safe-area-inset-top,0px) + 40px) 26px calc(28px + env(safe-area-inset-bottom,0px))', boxSizing: 'border-box' } },
        h('div', { style: { fontFamily: "'Unbounded'", fontSize: 34, fontWeight: 700, letterSpacing: 2, display: 'flex', alignItems: 'baseline' } }, 'F', h('span', { style: { position: 'relative' } }, 'Λ', h('span', { style: { position: 'absolute', left: '50%', bottom: 3, transform: 'translateX(-50%)', width: 7, height: 7, borderRadius: '50%', background: t.gold } })), 'RO'),
        h('div', { style: { flex: 1, minHeight: 24 } }), ...body));
  }
}
const H1 = { margin: 0, fontFamily: "'Bricolage Grotesque'", fontSize: 36, lineHeight: 1.05, fontWeight: 700, letterSpacing: -1.2, textWrap: 'pretty' };
const P = { margin: '12px 0 0', fontSize: 16, lineHeight: 1.5, opacity: 0.82, textWrap: 'pretty' };
const H2 = { margin: '34px 0 12px', fontFamily: "'Bricolage Grotesque'", fontSize: 24, fontWeight: 700, letterSpacing: -0.5, textWrap: 'pretty' };
const CHIP = { padding: '12px 10px', borderRadius: 16, background: 'rgba(255,255,255,.07)', border: '1px solid rgba(255,255,255,.1)', fontSize: 14, fontWeight: 700, lineHeight: 1.3, textAlign: 'center', display: 'flex', alignItems: 'center', justifyContent: 'center' };
const CARD = { display: 'flex', gap: 12, alignItems: 'flex-start', padding: 14, borderRadius: 20, background: 'rgba(255,255,255,.07)', border: '1px solid rgba(255,255,255,.1)' };
const STEPN = { flex: 'none', width: 30, height: 30, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 15 };
