// Opção para storage.download() de arquivo que o admin vai mudar e salvar:
//   supabase.storage.from('teachings').download(caminho, undefined, FRESH)
// Sem ela, o navegador pode devolver a cópia guardada antes da última edição,
// e salvar por cima dela desfaz a correção anterior sem avisar.
export const FRESH = { cache: 'no-store' };
