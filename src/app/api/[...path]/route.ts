// Unknown /api addresses (including Auth.js's unmounted ones) are a plain 404,
// not the app's "Page not found" page.
const notFound = () => new Response("Not found", { status: 404 });

export {
  notFound as DELETE,
  notFound as GET,
  notFound as PATCH,
  notFound as POST,
  notFound as PUT,
};
