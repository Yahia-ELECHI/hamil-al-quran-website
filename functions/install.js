// Lien public indépendant de la campagne /get. Aucun identifiant de visiteur.
const stores = {
  ios: 'https://apps.apple.com/app/id6749209998',
  android: 'https://play.google.com/store/apps/details?id=com.tajweed.quran_tajweed'
};

export async function onRequest({request, next}) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return next();
  const ua = request.headers.get('user-agent') || '';
  const manual = new URL(request.url).searchParams.has('choose');
  const preview = /bot\b|crawler|spider|preview|facebookexternalhit/i.test(ua);
  let store;
  if (!manual && !preview) {
    if (/iPhone|iPad|iPod/i.test(ua)) store = stores.ios;
    else if (/Android/i.test(ua)) store = stores.android;
  }
  // Pour Windows le téléchargement du programme doit rester un choix explicite.
  const source = store ? new Response(null, {status: 302, headers: {Location: store}}) : await next();
  const response = new Response(source.body, source);
  response.headers.set('Cache-Control', 'private, no-store');
  response.headers.append('Vary', 'User-Agent');
  return response;
}
