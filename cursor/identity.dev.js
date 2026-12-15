/**
 * Viewer used only when this process is a local dev server.
 * identity.js ignores this module as soon as CURSOR_APP_ID or VERCEL is set,
 * so a published app never treats a visitor as this person.
 */
export const DEV_VIEWER = {
  sub: "user:0",
  email: "",
  name: "David",
};
