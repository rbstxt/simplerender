/** One visitor. An IPv6 home has a whole /64 of addresses. */
export const visitor = (request) => {
  const ip = request.headers.get("CF-Connecting-IP") ?? "";
  return ip.includes(":") ? ip.split(":", 4).join(":") : ip;
};
