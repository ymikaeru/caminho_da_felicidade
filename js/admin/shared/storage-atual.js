// Opções para storage.download() de arquivo que o admin vai mudar e salvar:
//   supabase.storage.from('teachings').download(caminho, latest(), FRESH)
// Sem elas, o admin pode receber a cópia de antes da última edição, e salvar
// por cima dela desfaz a correção anterior sem avisar. São duas cópias:
// a do navegador (FRESH) e a do CDN do Supabase, que pode levar até 60 s para
// notar a troca e só é evitada com um endereço diferente a cada leitura (latest).
export const FRESH = { cache: 'no-store' };
export const latest = () => ({ cacheNonce: crypto.randomUUID() });
