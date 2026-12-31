// Texto de atividade de cada conta na aba Usuários do admin. Sem imports, para rodar nos testes.

const _dia = (d) => new Date(d).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });

// Último acesso conhecido: o sinal de presença do site (last_seen_at) ou o login que o
// próprio Supabase guarda (last_sign_in_at), o que for mais recente. O login cobre quem
// entrou enquanto a presença não era gravada (até 31/12/2026). null = nunca entrou.
export function lastAccess(u) {
  const datas = [u.last_seen_at, u.last_sign_in_at].filter(Boolean).map(d => new Date(d));
  return datas.length ? new Date(Math.max(...datas)) : null;
}

// active_days conta dias com action='view' (abertura de Ensinamento).
// Distingue: nunca entrou × entrou mas não leu × leu N dias (e voltou depois sem ler).
export function activityLabel(u) {
  const days = Number(u.active_days || 0);
  const acesso = lastAccess(u);
  if (days === 0) return acesso ? `Sem leituras · acessou ${_dia(acesso)}` : 'Nunca acessou';

  let txt = days === 1 ? '1 dia ativo' : `${days} dias ativos`;
  if (!u.last_visit) return txt;
  txt += ` · última leitura: ${_dia(u.last_visit)}`;
  if (acesso && acesso > new Date(u.last_visit) && _dia(acesso) !== _dia(u.last_visit)) {
    txt += ` · último acesso: ${_dia(acesso)}`;
  }
  return txt;
}
