/**
 * Viewer used only when POMPES_DEV=1 and CURSOR_APP_ID is unset.
 * A deployed app sets CURSOR_APP_ID and never treats a visitor as this person.
 */
export const DEV_VIEWER = {
  sub: "user:0",
  email: "",
  name: "David",
};
