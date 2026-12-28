/** Hands every request to /api/ to our service. */
export const onRequest = ({ request, env }) => env.SERVICE.fetch(request);
